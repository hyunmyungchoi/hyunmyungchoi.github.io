---
title: "가상 프로모션 서비스 구현기 - 6-2"
summary: "쿠폰 발급과 행사 중단이 겹칠 때, 양쪽에서 같은 행을 잠근 이유"
series: promotion
tags: ["쿠폰 발급", "동시성", "트랜잭션", "PostgreSQL"]
draft: false
date: 2026-12-20
order: 6
---

[6편-1](promotion-coupon-issuance.md)에서는 쿠폰을 받은 뒤 행사를 중단했다. 이번에는 쿠폰을 발급하는 도중에 행사를 중단해 봤다.

구매자가 **Get coupon**을 누르면 서버는 DB에서 해당 행사의 발급 기간과 중단 시각을 조회한다. 구매자가 이 행사에서 쿠폰을 받은 적이 없으면, 서버는 앞서 조회한 행사 정보를 바탕으로 새 쿠폰을 발급할 수 있는지 판단한다.

서버가 행사 정보를 조회한 직후 판매자가 **Stop promotion**을 누르는 상황을 두고 한 가지 가설을 세웠다.

> 쿠폰 발급과 행사 중단 메서드에 `@Transactional`을 붙이면, 판매자의 행사 중단 요청은 쿠폰 발급 트랜잭션이 끝날 때까지 대기할 것이다.

## 발급과 중단의 기준은 커밋 순서다

[제안요청서의 R-06](../attachments/promotion-operations-rfp-v1.1.pdf)과 [보충자료의 BR-13](../attachments/promotion-operations-client-supplement-v1.1.pdf)은 먼저 커밋한 쪽을 기준으로 삼는다. 발급이 먼저면 쿠폰은 원래 만료 시각까지 유효하다. 중단이 먼저면 구매자가 미리 신청했더라도 새 쿠폰을 발급할 수 없다.

[두 계정의 세션을 분리](https://velog.io/@hyunmyungchoi/동시성-테스트를-준비하다가-다시-공부한-쿠키와-세션)하고 [제안요청서의 T-17A](../attachments/promotion-operations-rfp-v1.1.pdf)에 따라 테스트했다.

먼저 구매자(`buyer01`) 화면에서 **Get coupon**을 눌러 쿠폰 발급을 요청했다. 서버는 일반 `SELECT`로 행사 정보를 조회하고, 구매자가 이 행사에서 쿠폰을 받은 적이 없음을 확인했다. 발급 코드는 새 쿠폰을 만들기 직전, 미리 걸어 둔 중단점에서 멈췄다.

![CouponService.issue()에서 쿠폰을 생성하는 59번째 줄에 걸어 둔 중단점](../images/promotion-6-issue-breakpoint.png)

발급 요청이 멈춰 있는 동안 판매자(`seller01`) 화면에서 **Stop promotion**을 눌렀다. 행사 상태는 곧바로 `STOPPED`로 바뀌었고, 쿠폰 발급 수는 0이었다.

VS Code에서 `F5`를 눌러 멈춰 둔 발급 코드를 이어서 실행했다. **이미 행사가 중단됐는데도 구매자의 쿠폰함에 새 쿠폰 한 장이 생겼다.**

![첫 테스트에서 구매자가 먼저 발급을 요청했다. 쿠폰 생성 직전에 실행이 멈춘 사이 판매자가 행사 중단을 먼저 커밋했다. F5로 실행을 재개하자 쿠폰 INSERT 후 발급이 커밋됐다.](../images/promotion-6-request-commit-order.svg)

**첫 테스트는 T-17A의 합격 기준을 충족하지 못했다.** 행사 중단이 먼저 커밋됐으니 구매자 요청을 끝까지 처리한 뒤에도 쿠폰과 발급 성공 이력은 모두 0건이어야 했다.

## 트랜잭션과 행 잠금의 차이

구매자의 발급 요청과 판매자의 중단 요청은 **서로 다른 트랜잭션에서 실행됐다.** [`@Transactional`](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/transaction/annotation/Transactional.html)은 `issue()`에서 쿠폰과 발급 이력을, `stop()`에서 행사 상태 변경과 중단 이력을 각각 [함께 커밋하거나 롤백하도록](https://www.postgresql.org/docs/16/tutorial-transactions.html) 묶는다.

PostgreSQL은 [MVCC(Multi-Version Concurrency Control)](https://www.postgresql.org/docs/16/mvcc-intro.html)로 한 행의 여러 버전을 관리한다. 일반 `SELECT`는 데이터의 스냅샷을 읽으므로 같은 행에 대한 다른 트랜잭션의 `UPDATE`를 막지 않는다. 그래서 발급 요청이 중단점에 멈춰 있는 동안 판매자는 행사 중단을 먼저 커밋할 수 있었다.

실행을 재개해도 서버가 처음 조회한 행사 객체의 `stoppedAt`은 비어 있었다. **발급 코드는 중단 전의 값으로 행사가 진행 중이라고 판단했다.**

## 행사 한 건에 비관적 잠금을 건 이유

처음엔 실무에서 쓰던 방식을 그대로 적용해 봤다. 쿠폰 발급을 커밋하기 직전에 행사 상태를 한 번 더 조회하도록 했다.

그런데 중단점을 마지막 조회 바로 다음 줄로 옮긴다고 생각해 보니 같은 문제가 남아 있었다. **마지막 조회와 발급 커밋 사이의 짧은 순간에도 판매자가 행사 중단을 먼저 커밋할 수 있었다.**

두 메서드에 [`synchronized`](https://docs.oracle.com/javase/specs/jls/se17/html/jls-17.html#jls-17.1)를 붙여도 발급은 `CouponService`, 중단은 `PromotionService`에서 처리하니 서로 다른 객체를 잠근다.

행사 엔티티에 `@Version`이 있어 [낙관적 잠금](https://jakarta.ee/specifications/persistence/3.2/jakarta-persistence-spec-3.2)도 검토했다. 그런데 `issue()`는 쿠폰과 발급 이력만 추가하고 행사를 수정하지 않는다. 그래서 `@Version`만으로는 발급 도중에 행사 버전이 바뀌었는지 알 수 없다.

발급 쪽에도 낙관적 잠금을 적용했다고 가정해 봤다. 구매자가 읽은 행사 버전은 `v1`이다. 판매자가 먼저 중단을 커밋하면 같은 행의 버전이 `v2`로 바뀐다. 발급 트랜잭션은 이 버전 충돌을 감지해 쿠폰과 발급 이력을 함께 롤백한다.

![낙관적 잠금 예시. 구매자가 행사 버전 1을 읽은 뒤 판매자가 중단을 커밋한다. 발급 시 버전 2와의 충돌을 확인해 발급을 롤백한다.](../images/promotion-6-optimistic.svg)

**발급과 중단은 모두 `promotion_drafts`에서 같은 행사를 읽는다.** 실험 1에서는 양쪽 모두 이 행을 조회할 때 비관적 잠금을 걸었다. 구매자가 먼저 잠금을 얻자 판매자는 조회 단계에서 기다렸다.

![비관적 잠금을 양쪽에 적용한 실험 1. 구매자가 발급을 커밋해 잠금을 풀면 판매자가 행사를 중단한다. 쿠폰은 한 장 남는다.](../images/promotion-6-pessimistic.svg)

두 경우 모두 구매자가 먼저 발급을 요청했다. 낙관적 잠금 예시에서는 중단이 먼저 커밋돼 쿠폰이 0장이고, 실험 1에서는 발급이 먼저 커밋돼 1장이다. **낙관적 잠금으로도 R-06을 충족할 수 있다.**

이번에는 **행사를 조회할 때 두 요청의 순서를 정할 수 있는 비관적 잠금**을 선택했다. 판매자가 먼저 행사를 잠그고 중단을 커밋하면, 기다리던 발급 요청은 이미 중단된 행사를 읽는다. 기존의 행사 상태 검사만으로 쿠폰을 만들기 전에 발급을 거절할 수 있어, 발급 쪽에서 버전 충돌을 따로 처리하는 것보다 구현이 단순했다.

## 잠금 위치와 순서를 바꾼 세 가지 실험

먼저 구매자의 `findById()`와 판매자의 `lockManaged()`에 `@Lock(LockModeType.PESSIMISTIC_WRITE)`를 붙였다.

![판매자가 관리하는 행사 한 건을 조회하는 lockManaged()에 @Lock(LockModeType.PESSIMISTIC_WRITE)를 적용한 코드](../images/promotion-6-lock-managed.png)

판매자 코드에서 `@Query`는 어떤 행사를 조회할지 정한다. [`@Lock`](https://docs.spring.io/spring-data/jpa/reference/jpa/locking.html)은 이 조회에 적용할 잠금 방식을 지정하는 어노테이션이다. `PESSIMISTIC_WRITE`는 JPA의 비관적 쓰기 잠금 모드다. **행사를 수정하기 전, 조회하는 시점에 이미 해당 행을 잠근다.**

이 프로젝트에서 사용하는 Hibernate의 `PostgreSQLDialect`는 기본 설정에서 `PESSIMISTIC_WRITE`를 지정한 조회문에 `FOR NO KEY UPDATE`를 붙인다. [SQL을 직접 작성할 때](https://www.postgresql.org/docs/16/sql-select.html)는 `FOR UPDATE`와 `FOR NO KEY UPDATE` 중 하나를 선택할 수 있다.

[PostgreSQL의 행 잠금 표](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS)를 보면 `FOR UPDATE`는 `FOR KEY SHARE`와 충돌하고, `FOR NO KEY UPDATE`는 충돌하지 않는다. 다만 이번 실험처럼 두 트랜잭션이 같은 행에 `FOR NO KEY UPDATE`를 요청하면 **나중에 온 쪽은 먼저 잠근 쪽이 커밋하거나 롤백할 때까지 기다린다.**

| 실험 | 조회 시 잠금 | 먼저 잠근 쪽 | 대기한 SQL | 결과 |
|---|---|---|---|---|
| 1 | 양쪽 | 구매자 | 판매자 `SELECT` | 1장 발급 후 중단 |
| 2 | 구매자만 | 구매자 | 판매자 `UPDATE` | 1장 발급 후 중단 |
| 3 | 양쪽 | 판매자 | 구매자 `SELECT` | 중단 후 발급 거절 |

실험 1과 2에서는 모두 발급이 먼저 커밋됐다. 그런데 2026년 12월 20일 앱이 `clock.instant()`로 기록한 시각을 비교하니 **실험 2에서만 중단 시각이 발급 시각보다 앞섰다.**

| 실험 | 행사 | 쿠폰 발급 시각 (KST) | 행사 중단 시각 (KST) |
|---|---|---|---|
| 1 | 5번 | 17:50:21.834899 | 17:50:21.856879 |
| 2 | 6번 | **18:02:09.390793** | **17:59:57.438486** |

실험 1에서는 판매자가 `SELECT`에서 기다린 뒤 중단 시각을 정했다. 실험 2에서는 **중단 시각을 정한 뒤 `UPDATE`에서 기다렸다.**

![실험 2. 판매자는 17시 59분 57초에 중단 시각을 계산하고 UPDATE에서 기다렸다. 구매자는 18시 2분 9초에 쿠폰을 생성했다. 발급 커밋으로 잠금이 풀리자 판매자가 중단을 커밋했다.](../images/promotion-6-issue-stop-timing.svg)

디버거로 발급을 멈춰 둔 탓에 두 기록이 약 2분 12초 벌어졌다. 시각만 보면 처음처럼 행사 중단 뒤에 쿠폰이 발급된 것 같았다. 하지만 실험 2에서는 판매자의 `UPDATE`가 기다리는 동안 **발급이 먼저 커밋됐다.** 이번에는 쿠폰 한 장이 남는 게 R-06에 맞는 결과였다.

<details>
<summary>실험 1과 2에서 판매자가 기다린 SQL과 중단 시각을 정한 코드 보기</summary>

**실험 1**에서 양쪽이 모두 잠금을 걸자 판매자 세션 `2613`은 `SELECT`에서 구매자 세션 `2612`를 기다렸다.

![5번 행사에서 판매자 세션 2613이 구매자 세션 2612를 기다리는 SELECT](../images/promotion-6-lock-select.png)

**실험 2**에서 구매자만 잠금을 걸자 판매자 세션 `2687`은 `UPDATE`에서 구매자 세션 `2686`을 기다렸다.

![6번 행사에서 판매자 세션 2687이 구매자 세션 2686을 기다리는 UPDATE](../images/promotion-6-lock-update.png)

**실험 2의 판매자 코드**에서 조회와 버전 검사를 마친 뒤 구한 `now`를 행사와 중단 이력에 함께 썼다.

![판매자 조회 잠금을 뺀 stop()에서 일반 조회 후 구한 now를 행사와 중단 이력에 함께 기록한다.](../images/promotion-6-stop-clock.png)

</details>

처음 오류를 재현할 때는 **구매자가 먼저 발급을 요청했다.** 실험 3에서는 양쪽에 잠금을 걸고 **판매자가 먼저 중단을 요청했다.** 판매자가 행사를 잠근 직후 실행을 멈추고 구매자 탭에서 쿠폰 발급을 요청했다.

구매자 세션 `4151`의 `blocking_pids`에 판매자 세션 `4150`이 찍혔다. 구매자가 행사 조회에서 기다리고 있었다.

![구매자 세션 4151이 판매자 세션 4150의 잠금이 풀리기를 기다린다.](../images/promotion-6-buyer-waits.png)

판매자 요청을 재개해 중단을 커밋하자 발급 요청이 거절됐다. **쿠폰과 발급 성공 이력은 모두 0건이었다.**

<details>
<summary>실험 3에서 두 요청이 실행한 SQL과 발급 거절 화면 보기</summary>

**판매자 세션 4150**은 행사 ID와 판매처 ID를 조건으로 조회해 먼저 잠금을 얻었다.

![판매자는 행사 ID와 판매처 ID로 행사를 조회하면서 FOR NO KEY UPDATE로 잠갔다.](../images/promotion-6-seller-first-query.png)

**구매자 세션 4151**은 같은 행사 ID로 `SELECT`를 실행해 `FOR NO KEY UPDATE`에서 기다렸다.

![구매자는 행사 ID로 같은 행을 조회하며 FOR NO KEY UPDATE에서 기다렸다.](../images/promotion-6-buyer-wait-query.png)

**중단이 확정된 뒤** 구매자 화면에 신규 쿠폰을 발급받을 수 없다는 안내가 떴다.

![구매자 쿠폰함에 신규 발급을 받지 않는 행사라는 안내가 표시됐다.](../images/promotion-6-issue-rejected.png)

</details>

## 결론

`@Transactional`만으로는 구매자가 읽은 행사 상태를 커밋할 때까지 유지할 수 없었다. 그래서 구매자는 발급 여부를 판단하기 전에 행사 한 건을 잠그도록 했다.

제안요청서는 잠금 방식까지 지정하지 않았다. 실험 2처럼 기록된 시각과 커밋 순서가 어긋나는 일을 줄이려고 판매자도 같은 행을 잠근 뒤 중단 시각을 정했다.

다만 판매자가 중단 버튼을 누르지 않아도 **같은 행사에 발급 요청이 몰리면 구매자끼리도 서로 기다리게 된다.**

9편에서는 낙관적 잠금과 비관적 잠금이 각각 R-06을 충족하는지 확인한 뒤, 같은 조건에서 부하 테스트를 해 보려 한다. 같은 행사에 발급 요청을 보내면서 두 방식의 응답 시간과 초당 처리 건수를 비교할 예정이다.

6편-1에서는 행사를 중단해도 기존 쿠폰의 만료 시각이 바뀌지 않는 걸 확인했다. 다음 편에서는 [T-17B](../attachments/promotion-operations-rfp-v1.1.pdf)에 따라 **중단 전에 받은 쿠폰을 중단 후 모의 주문에 적용해** 할인 금액을 확인한다.
