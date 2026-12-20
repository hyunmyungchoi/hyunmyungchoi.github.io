---
title: "가상 프로모션 서비스 구현기 - 6-2"
summary: "쿠폰 발급보다 행사 중단 시각이 2분 먼저 찍힌 이유"
series: promotion
tags: ["쿠폰 발급", "동시성", "트랜잭션", "PostgreSQL"]
draft: false
date: 2026-12-20
order: 6
---

[6편-1](promotion-coupon-issuance.md)에서는 `buyer01`이 쿠폰을 받은 걸 확인하고 나서 `seller01`이 행사를 중단했다. 이번에는 구매자가 **Get coupon**을 누르고 응답을 기다리는 사이에 판매자가 **Stop promotion**을 누른다.

구매자는 행사가 진행 중일 때 버튼을 눌렀으니 쿠폰이 들어올 거라고 생각할 만하다. 판매자는 중단 완료 안내를 본 순간부터 발급 수가 더 늘지 않기를 기대한다.

판매자가 “행사를 중단했는데 쿠폰이 한 장 더 나갔다”고 문의하는 상황도 생각해 봤다. 내가 이 문의를 받은 운영자라면 **쿠폰 발급 시각과 행사 중단 시각**부터 비교했을 것 같다. 막상 테스트해 보니 그 두 시각만 보고는 오히려 잘못된 결론을 내릴 수 있었다.

## 발급과 중단의 순서를 정하는 기준

[발주기관 보충자료 8쪽의 BR-13](../attachments/promotion-operations-client-supplement-v1.1.pdf)에 따르면 **각 작업의 DB 트랜잭션이 커밋되는 순간** 발급과 중단이 확정된다. 중단이 먼저 커밋되면 아직 확정되지 않은 신규 발급 요청도 거절해야 한다. 발급이 먼저 커밋되면 판매자가 행사를 중단해도 그 쿠폰의 사용 기한은 유지된다.

![구매자가 먼저 발급을 요청한 두 경우. 중단이 먼저 확정되면 쿠폰은 0장, 발급이 먼저 확정되면 1장이다.](../images/promotion-6-issue-stop.svg)

[제안요청서 9쪽의 T-17A](../attachments/promotion-operations-rfp-v1.1.pdf)에 나온 첫 번째 경우부터 해 보기로 했다. 발급 요청을 잠시 멈추고 중단을 먼저 확정한 다음 발급을 재개한다. 이때 쿠폰도, 발급에 성공했다는 이력도 남으면 안 된다.

## 발급 수가 0일 때 행사를 중단했다

테스트용 행사를 새로 만들고 Edge에 탭을 두 개 열었다. 한쪽에서 `buyer01`로 쿠폰함을 열고 다른 쪽에서 `seller01`로 로그인했다. 그런데 구매자 탭을 새로고침하니 쿠폰함에 들어갈 수 없었다. 두 탭이 세션 쿠키를 공유하고 있었다.

구매자는 `localhost:8080`, 판매자는 `127.0.0.1:8080`으로 접속해 두 계정의 로그인을 유지했다. 같은 톰캣에 접속하면서도 세션이 분리되는 이유는 [동시성 테스트를 준비하다가 다시 공부한 쿠키와 세션](https://velog.io/@hyunmyungchoi/동시성-테스트를-준비하다가-다시-공부한-쿠키와-세션)에 따로 정리했다.

두 탭을 아무리 빨리 오가도 쿠폰이 저장되기 직전에 맞춰 중단 버튼을 누르기는 어려웠다. 그래서 VS Code에서 `CouponService.issue()`의 다음 줄에 중단점을 걸었다.

```java
var coupon = new Coupon(promotion, customerId, clock.instant());
```

`buyer01`이 **Get coupon**을 누르자 이 줄을 실행하기 직전에 멈췄다. 행사 정보를 읽고 기존에 받은 쿠폰이 없는 것까지 확인한 시점이다.

구매자 요청을 멈춰 둔 채 판매자 탭에서 **Stop promotion**을 눌렀다. 바로 중단 완료 안내가 떴다. 발급 수는 **0**이었다.

![구매자가 쿠폰을 만들기 직전에 판매자 화면에 STOPPED와 Coupons issued 0이 표시됐다.](../images/promotion-6-stop-before-issue.png)

이제 **F5**를 누르면 발급이 거절될 줄 알았다. 그런데 구매자에게 쿠폰이 한 장 생겼다.

## 트랜잭션 안에서 읽은 행사 정보

처음에는 `CouponService.issue()`에 `@Transactional`을 붙였으니 발급이 끝날 때까지 판매자가 기다릴 거라고 생각했다. 쿠폰과 발급 이력은 이 트랜잭션 안에서 함께 저장된다.

그런데 당시 `drafts.findById()`로 행사를 읽을 때 실행한 SQL은 일반 `SELECT`였다. PostgreSQL은 같은 행의 여러 버전을 관리하는 [MVCC](https://www.postgresql.org/docs/16/mvcc-intro.html)를 사용한다. 일반 `SELECT`가 획득한 잠금은 판매자의 `UPDATE`와 충돌하지 않는다.

그렇더라도 발급을 재개하면 `Coupon` 생성자에서 행사 상태를 검사하니 거절돼야 할 것 같았다. 중단점을 걸었던 줄을 다시 읽었다. 쿠폰을 만들 때 넘긴 `promotion`과 `clock.instant()`는 같은 줄에 있지만 값을 가져온 시점이 달랐다.

- `promotion`은 판매자가 행사를 중단하기 **전에** JPA로 읽어 둔 행사 객체다.
- `clock.instant()`는 내가 **F5를 누른 뒤**에 실행된다.

판매자가 DB에 중단 시각을 기록해도 구매자가 읽어 둔 객체의 `stoppedAt`은 여전히 비어 있다. 결국 `promotion.stateAt(now)`를 호출할 때 **발급 기간은 현재 시각으로 확인하면서 중단 여부는 처음 읽어 둔 값으로 판단하고 있었다.**

## 잠금을 걸 곳을 정하기까지

쿠폰을 저장하기 직전에 DB에서 행사 상태를 한 번 더 읽어도, 그 직후에 판매자가 행사를 중단할 수 있다. 그래서 행사 상태를 확인한 뒤 발급을 커밋할 때까지 그 상태를 유지하는 방법을 찾아봤다.

애플리케이션 안에서 `synchronized`를 쓴다면 발급과 중단을 담당하는 두 서비스가 같은 잠금 객체를 공유해야 한다. 나중에 앱을 두 대로 늘리면 서로 다른 JVM에서 실행되는 요청까지 이 방법으로 묶을 수는 없다.

행사 엔티티에 붙여 둔 `@Version`도 살펴봤다. 두 판매자가 같은 초안을 수정하면 버전이 달라진 걸 감지할 수 있다. 그런데 구매자는 행사 정보를 읽고 `coupons`에 새 행을 넣을 뿐이다. 지금 발급 코드에는 저장할 때 행사 버전을 다시 검사하는 과정이 없다.

그래서 두 요청이 공통으로 읽는 `promotion_drafts`의 행사 한 행을 잠그기로 했다.

## 발급과 중단 양쪽에 잠금을 걸었다

구매자 쪽 `findById()`에 `@Lock(LockModeType.PESSIMISTIC_WRITE)`를 붙였다. 판매자 쪽 `stop()`에서는 같은 잠금 방식을 사용하는 기존의 `lockManaged()`로 행사를 조회하도록 바꿨다. 같은 행사에 대해서는 한 번에 한 요청만 이 잠금을 얻는다. 서로 다른 구매자끼리도 기다리게 되지만, 우선 구매자 한 명과 판매자 한 명으로 테스트했다.

5번 행사를 새로 만들고 구매자가 행사를 읽은 직후에 중단점을 하나 더 걸었다. PostgreSQL의 `pg_stat_activity`에서 구매자 쪽 SQL을 확인했다. `FOR UPDATE`를 예상했는데 조회문 끝에 다른 문구가 보였다.

```sql
from public.promotion_drafts pd1_0
where pd1_0.id = $1
for no key update of pd1_0
```

JPA에서는 `PESSIMISTIC_WRITE`로 잠금 방식을 지정하고, Hibernate가 DB에 맞는 SQL을 만든다. [PostgreSQL의 행 잠금 표](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS)를 보니 `FOR NO KEY UPDATE`끼리도 같은 행에서 충돌한다. 구매자가 먼저 이 잠금을 얻으면 판매자는 구매자의 트랜잭션이 끝날 때까지 기다리게 된다.

구매자가 잠금을 얻은 상태에서 판매자 탭으로 옮겨 **Stop promotion**을 눌렀다. 이번엔 중단 완료 안내가 뜨지 않았다.

판매자 요청이 어디서 멈췄는지 보려고 DB 세션을 조회했다. 결과에서 `wait_event_type`이 `Lock`인 행을 찾았다. 그 행의 `query`를 보면 어느 SQL이 기다리는지, [pg_blocking_pids](https://www.postgresql.org/docs/16/functions-info.html)로 구한 `blocking_pids`를 보면 어느 세션이 막고 있는지 알 수 있다.

![판매자 세션 2613의 대기 유형은 Lock이고 blocking_pids에는 구매자 세션 2612가 표시된다. 대기 중인 쿼리는 SELECT로 시작한다.](../images/promotion-6-lock-select.png)

판매자 세션 `2613`이 구매자 세션 `2612`를 기다리고 있었다. 표에서 잘린 `query`를 끝까지 읽어 보니 마지막 줄에 `for no key update`가 있었다. 판매자는 **행사를 조회하는 SELECT**에서 이미 멈춰 있었다.

```sql
select pd1_0.id, pd1_0.created_by, pd1_0.issue_end_kst,
       pd1_0.merchant_id, pd1_0.name, pd1_0.published_at,
       pd1_0.issue_start_kst, pd1_0.stopped_at,
       pd1_0.discount_amount, pd1_0.maximum_discount,
       pd1_0.minimum_eligible, pd1_0.discount_percent, pd1_0.version
from public.promotion_drafts pd1_0
where pd1_0.id = $1
  and pd1_0.merchant_id in ($2)
for no key update of pd1_0
```

구매자 쪽 실행을 재개하자 발급 트랜잭션이 커밋되면서 잠금이 풀렸다. 그제야 판매자가 행사를 중단할 수 있었다. 5번 행사에는 2번 쿠폰 한 장이 남았다.

처음과 똑같이 구매자가 먼저 버튼을 눌렀지만 **두 작업이 확정된 순서가 바뀌었다.** 잠금이 없을 때는 구매자 요청을 멈춰 둔 사이에 중단이 먼저 끝났다. 이번에는 판매자가 기다렸으니 발급이 먼저 끝났다. 앞에서 그려 본 두 번째 경우다.

잠금을 적용한 뒤 **중단이 먼저 확정되는 경우(T-17A)**는 따로 확인해야 한다. 그때는 구매자가 `findById()`를 호출하기 전에 요청을 멈추고, 행사 중단이 끝난 뒤 발급을 재개해야 한다.

## 판매자 쪽 조회에서만 잠금을 빼 봤다

구매자가 이미 그 행을 잠갔으니 판매자는 어차피 `UPDATE`를 실행할 때 기다려야 한다. 그렇다면 판매자 쪽에서 굳이 조회할 때부터 잠금을 걸 필요가 없어 보였다.

구매자의 잠금은 유지하고 판매자의 `stop()`에서만 잠금 조회를 일반 조회로 바꿨다. 판매처 관리 권한과 버전 검사는 그대로 뒀다. 새로 만든 6번 행사에서도 쿠폰 생성 직전에 발급 요청을 멈추고 판매자 탭에서 중단 버튼을 눌렀다.

이번에는 구매자와 판매자 세션을 함께 조회했다. 구매자 세션 `2686`은 트랜잭션을 열어 둔 채 다음 명령을 기다리고 있었다. 판매자 세션 `2687`의 `blocking_pids`에는 `2686`이 찍혔다.

![구매자 세션 2686은 idle in transaction 상태다. 판매자 세션 2687은 UPDATE에서 잠금을 기다리며 blocking_pids에 2686이 표시된다.](../images/promotion-6-lock-update.png)

판매자의 SQL을 펼쳐 보니 예상대로 이번에는 **행사를 수정하는 UPDATE**에서 기다리고 있었다.

```sql
update public.promotion_drafts
set created_by = $1, issue_end_kst = $2,
    merchant_id = $3, name = $4, published_at = $5,
    issue_start_kst = $6, stopped_at = $7,
    discount_amount = $8, maximum_discount = $9,
    minimum_eligible = $10, discount_percent = $11,
    version = $12
where id = $13 and version = $14
```

F5를 누르자 3번 쿠폰이 발급되고 행사 중단도 완료됐다.

여기까지만 봤으면 판매자 쪽 잠금은 그대로 빼 뒀을 것 같다. 그런데 두 행사의 발급 시각과 중단 시각을 나란히 놓고 보니 순서가 달랐다.

## 중단 시각보다 2분 늦게 찍힌 발급 시각

2026년 12월 20일에 테스트한 두 행사의 `coupons.issued_at`과 `promotion_drafts.stopped_at`을 한국 시각으로 비교했다.

| 행사 | 판매자가 기다린 SQL | 쿠폰 발급 시각 | 행사 중단 시각 |
|---|---|---|---|
| 5번 | SELECT | 17:50:21.834899 | 17:50:21.856879 |
| 6번 | UPDATE | **18:02:09.390793** | **17:59:57.438486** |

5번 행사는 발급 시각이 약 22밀리초 앞섰다. 6번 행사는 거꾸로 **중단 시각이 약 2분 12초 앞섰다.** `promotion_events`에서 두 작업의 이력을 찾아봐도 시각은 표와 같았다.

판매자 코드에서 **중단 시각을 정하는 줄**을 찾아봤다. `PromotionService.stop()`은 행사 조회와 버전 검사를 마치면 다음 네 줄을 실행한다.

```java
var now = clock.instant();
var event = PromotionEvent.stopped(id, sellerId, now, reason);
draft.stop(now);
events.save(event);
```

**5번 행사**에서는 판매자가 `SELECT`에서 기다렸다. 구매자의 트랜잭션이 끝나고 잠금이 풀린 뒤에야 판매자 쪽에서 `clock.instant()`를 실행했다.

**6번 행사**에서는 일반 조회가 바로 끝났다. 판매자는 17시 59분 57초에 구한 `now`를 행사와 중단 이력에 넣은 뒤 `UPDATE`에서 기다렸다. 구매자의 발급 처리가 끝나고 판매자의 `UPDATE`가 진행돼도 변수에 담아 둔 시각은 그대로였다.

표의 발급 시각과 중단 시각은 애플리케이션에서 구한 값이다. 6번 행사에서 두 값이 2분 넘게 벌어진 건 디버거로 발급 요청을 멈춰 뒀기 때문이다. 잠금이 풀린 정확한 시각은 측정하지 않았고, DB의 커밋 시각 추적도 꺼져 있었다.

두 작업의 순서는 잠금 대기와 저장 결과를 함께 보고 판단했다. 두 실험 모두 구매자가 잠금을 풀어야 판매자의 SQL이 끝날 수 있었고, 실행을 재개한 뒤에는 쿠폰과 행사 중단 기록이 모두 DB에 남았다.

다시 운영자 입장에서 6번 행사 기록을 읽어 봤다. 17시 59분에 중단한 행사에서 18시 2분에 쿠폰이 나간 것으로 보인다. 처음에 잠금 없이 재현했던 문제와 구분하기 어려웠다.

처음에는 판매자가 어차피 `UPDATE`에서 기다릴 테니 조회할 때 걸었던 잠금을 빼도 된다고 생각했다. 그런데 **두 번 다 판매자는 기다렸지만, 한 번은 기다린 뒤에 시각을 구했고 다른 한 번은 시각을 정해 놓고 기다렸다.**

운영자가 `stopped_at`을 보고 행사 중단 시점을 판단한다면, 지금 구조에서는 판매자도 행사를 조회할 때 잠금을 얻고 나서 중단 시각을 구하는 편이 낫다고 생각한다.
