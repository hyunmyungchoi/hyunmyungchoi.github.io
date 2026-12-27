---
title: "가상 프로모션 서비스 구현 - 7-2"
summary: "쿠폰 중복 사용 방지와 동시성"
series: promotion
tags: ["PostgreSQL", "JUnit"]
draft: false
date: 2026-12-26
order: 7
---

[7편-1](promotion-order-coupon.md)에서는 2번 쿠폰으로 주문을 마친 뒤 쿠폰 목록을 다시 확인했다. 다음 주문에서 고를 수 있는 건 1번 쿠폰뿐이었다. 주문을 취소해도 2번 쿠폰은 돌아오지 않았다.

![7편-1 마지막에 확인한 쿠폰함. 검정 티셔츠 할인 2번은 1번 주문에 썼고 겨울맞이 할인 1번은 아직 남아 있다.](../images/promotion-7-1-used.jpg)

## 같은 쿠폰으로 주문서 두 개를 준비했다

실제 국세 업무 프로젝트를 할 때 우리 개발팀은 탭 하나에서 업무를 처음부터 끝까지 테스트했다. 그런데 고객사 담당자들은 같은 업무 화면을 여러 탭에 띄워 놓고 작업하곤 했다. 탭 하나로 테스트할 때는 잡지 못한 문제가 운영 중에 종종 생겼다.

그 경험을 떠올려 이번에도 탭을 두 개 열어 확인해 보기로 했다. 미리보기에서는 쿠폰을 예약하지 않도록 구현했다. 그래서 **첫 주문을 확정하기 전에 다른 탭에서도 같은 쿠폰을 골라 둘 수 있다.**

로컬 PostgreSQL 16에 지난 편과 똑같이 취소한 주문 한 건과 아직 쓰지 않은 쿠폰 한 장을 준비했다. `buyer01`로 로그인하고 **Shop**을 두 탭에 열었다.

나중에 주문 내역만 봐도 어느 탭에서 보낸 주문인지 구분할 수 있게 **탭 A에는 검정 티셔츠 M과 L을 한 장씩 담고 탭 B에는 M만 두 장 담았다.**

A에서 1번 쿠폰인 **겨울맞이 할인**을 고르고 **Preview order**를 눌렀다. 주문을 확정하지 않고 B에서도 같은 쿠폰을 골라 미리보기를 열었다.

| 탭 A에서 M과 L 한 장씩 | 탭 B에서 M 두 장 |
|---|---|
| ![탭 A에서 M과 L을 한 장씩 담고 겨울맞이 할인을 골랐다. 결제 예정액은 3만 7천 원이다.](../images/promotion-7-2-tab-a.jpg) | ![탭 B에서도 겨울맞이 할인을 골랐다. M이 두 장이고 L은 0장이다. 결제 예정액은 3만 7천 원이다.](../images/promotion-7-2-tab-b.jpg) |

두 탭 모두 4만 원에서 3천 원을 할인한 **3만 7천 원**이 결제 예정액으로 표시됐다.

## 두 주문을 차례로 보내 봤다

[보충자료 BR-09](../attachments/promotion-operations-client-supplement-v1.1.pdf)에 따르면 쿠폰 한 장은 한 번만 쓸 수 있다. 두 주문을 차례로 보낼 때와 [제안요청서의 T-07](../attachments/promotion-operations-rfp-v1.1.pdf)처럼 동시에 보낼 때를 나눠서 테스트했다. 테스트 도중에 쿠폰과 미리보기가 만료되지 않도록 시계는 고정했다.

먼저 A에서 **Place order**를 누르고 주문 접수까지 확인한 뒤 B에서도 **Place order**를 눌렀다. 예상대로 A만 접수되고 B는 거절됐다.

주문을 확정하는 `PurchaseService.placeOrder()`에서는 주문을 저장하기 전에 `checkoutCoupons()`로 사용 가능한 쿠폰을 다시 조회하도록 했다.

![PurchaseService.java의 199번째 줄에서 checkoutCoupons로 쿠폰을 다시 조회한다. 할인액을 계산하고 미리보기와 대조한 뒤 208번째 줄에서 orders.save로 주문을 저장한다.](../images/promotion-7-2-checkout-code.png)

`checkoutCoupons()`의 조회 조건에 `NOT EXISTS`를 넣었다. `orders`에 같은 쿠폰 번호로 접수한 주문이 한 건이라도 있으면 해당 쿠폰을 조회 대상에서 제외한다.

B가 199번째 줄에서 쿠폰을 조회할 때는 A가 이미 주문을 커밋한 뒤였다. 그래서 1번 쿠폰은 조회되지 않았고 B는 208번째 줄의 `orders.save()`까지 가지 못했다.

## 3천 원짜리 쿠폰 한 장으로 6천 원이 할인됐다

주문 직전에 쿠폰을 다시 조회하는 것만으로도 중복 사용을 막을 수 있는지 확인해 봤다. 재조회 코드는 그대로 두고 **테스트 DB에서만** `orders.coupon_id`의 유니크 키를 뺐다.

테스트할 때마다 DB를 1번 쿠폰을 쓰기 전으로 되돌리고 두 주문서를 새로 만들었다.

두 탭에서 아무리 빨리 버튼을 눌러도 A가 먼저 커밋하면 앞에서 해 본 테스트와 똑같다.

두 요청이 확실히 겹치도록 테스트 DB에 `BEFORE INSERT` 트리거를 달았다. 쿠폰 조회를 마친 두 요청을 주문 저장 직전에 멈추기 위해서다.

A가 멈춰 있는 동안 B도 1번 쿠폰을 조회했다. 아직 A가 주문을 저장하지 않았으니 두 요청 모두 1번 쿠폰을 미사용으로 판단했다.

![유니크 키가 없을 때의 진행 예시. 두 탭 모두 1번 쿠폰을 미사용으로 확인한 뒤 각각 주문을 저장하고 커밋한다.](../images/promotion-7-2-no-unique.svg)

멈춰 둔 두 요청을 함께 풀어 주고 **My orders**를 열어 봤다.

![유니크 키를 뺀 상태에서 3번 주문과 2번 주문이 모두 접수됐다. 두 주문 모두 Coupon #1 applied가 표시된다.](../images/promotion-7-2-two-orders.jpg)

2번 주문에는 M과 L이 한 장씩 들어 있고 3번 주문에는 M이 두 장 들어 있다. `orders`에서도 두 주문의 `coupon_id`가 모두 1이었다. **쿠폰 한 장으로 판매자가 부담한 할인액이 3천 원에서 6천 원으로 늘었다.**

## 유니크 키를 걸자 한쪽이 기다렸다

DB를 다시 1번 쿠폰을 쓰기 전으로 되돌리고 `orders.coupon_id`에 유니크 키를 걸었다. 같은 조건으로 두 탭에서 주문했을 때 이번에는 A만 접수됐다.

두 요청이 어디서 갈리는지 확인하려고 두 탭의 주문을 로컬 앱에서 HTTP 요청 두 건으로 재현했다.

![주문 확정 요청 A와 B는 서로 다른 orderToken을 보낸다. A의 수량은 M 한 장과 L 한 장이고 B는 M 두 장이다. couponId는 둘 다 1이다.](../images/promotion-7-2-post-fields.png)

`quantities[1]`은 M 수량이고 `quantities[2]`는 L 수량이다. **요청 번호(`orderToken`)는 서로 다르고 쿠폰 번호(`couponId`)는 둘 다 1이다.**

이번에는 `AFTER INSERT` 트리거를 하나 더 달았다. A가 `orders`에 주문을 넣은 뒤 커밋하기 직전에 멈추고 B가 같은 쿠폰 번호로 주문을 넣도록 순서를 맞췄다.

테스트 코드에서 별도 DB 연결을 열고 아래 SQL을 반복 실행했다. `pg_stat_activity`의 `wait_event`로 각 연결이 기다리는 이유를 확인했다. `pg_blocking_pids(pid)`는 해당 연결의 진행을 막고 있는 연결 번호를 반환한다.

```sql
SELECT pid, state, wait_event_type, wait_event,
       pg_blocking_pids(pid)::text AS blocked_by,
       left(query, 25) AS query
FROM pg_stat_activity
WHERE datname = current_database()
  AND pid <> pg_backend_pid()
  AND state = 'active'
  AND query ILIKE '%insert into %orders%'
ORDER BY query_start;
```

터미널에서 직접 확인하려면 위 SQL을 `wait-query.sql`로 저장한다. 파일을 저장한 폴더에서 `psql`로 앱과 같은 DB 계정을 써서 테스트 DB에 접속한다. **주문이 대기하는 동안** `psql`에서 다음 명령을 실행하면 된다. 두 요청이 끝나면 조회 결과에서 사라진다.

```text
\i wait-query.sql
```

![주문을 넣기 전에는 두 연결이 모두 테스트용 잠금에서 대기한다. A가 주문을 넣은 뒤 B의 연결 10048은 transactionid 대기로 바뀌고 blocked_by에 A의 연결 번호 56452가 찍힌다.](../images/promotion-7-2-pg-wait.png)

위쪽은 두 요청이 쿠폰 조회를 마치고 `INSERT` 직전에 멈춘 시점이다. A(`56452`)와 B(`10048`) 모두 테스트용 잠금(`advisory`)을 걸어 둔 연결 `34060`을 기다렸다.

아래쪽은 A가 주문을 넣고 커밋하기 직전에 멈춘 시점이다. B의 테스트용 잠금을 풀자 B의 `wait_event`가 `transactionid`로 바뀌었다. **B의 `blocked_by`에 표시된 `{56452}`는 이제 B가 A의 트랜잭션이 끝나기를 기다린다는 뜻이다.**

A가 롤백하면 B는 1번 쿠폰을 쓸 수 있다. 그래서 [PostgreSQL은 A가 커밋할지 롤백할지 정해진 뒤에 중복 여부를 판단한다](https://www.postgresql.org/docs/16/index-unique-checks.html).

A의 테스트용 잠금을 풀자 A가 주문을 커밋했다. B는 유니크 키 `uq_orders_coupon_id`에 걸려 중복 키 오류(`23505`)가 났고 주문은 롤백됐다.

![Hibernate 로그에 SQLState 23505와 유니크 키 이름 uq_orders_coupon_id가 찍혔다. 중복된 값은 coupon_id 1이다.](../images/promotion-7-2-duplicate-key.png)

이 오류가 나면 구매자에게 이미 사용한 쿠폰이라고 안내하도록 구현했다. 두 탭에서 확인한 결과도 예상과 같았다.

탭 A에서는 2번 주문이 접수됐다.

![탭 A의 주문 접수 안내. Order #2 was accepted.](../images/promotion-7-2-accepted.jpg)

탭 B에는 이미 사용한 쿠폰이라는 메시지가 표시됐다.

![탭 B의 쿠폰 사용 안내. This coupon has already been used.](../images/promotion-7-2-rejected.jpg)

B의 주문이 할인 없이 4만 원에 접수된 건 아닌지도 확인하려고 테스트 DB에서 주문을 전부 조회했다.

```sql
SELECT id, coupon_id, discount_amount, total_amount, status
FROM orders
ORDER BY id;
```

![주문 테이블에는 2번 쿠폰을 썼다가 취소한 1번 주문과 1번 쿠폰을 사용해 접수한 2번 주문만 남았다.](../images/promotion-7-2-query-result.png)

지난 편에서 취소한 1번 주문을 제외하면 새로 접수된 주문은 2번 한 건뿐이었다. **My orders**에서도 A에 담았던 M과 L이 한 장씩인 걸 확인했다.

![My orders에 M과 L을 한 장씩 주문한 2번과 지난 편에서 취소한 1번만 남았다.](../images/promotion-7-2-my-orders.jpg)

같은 1번 쿠폰으로 접수된 주문을 유니크 키 적용 전후로 비교했다.

![1번 쿠폰을 쓴 주문을 비교했다. 유니크 키를 뺐을 때는 두 건에 6천 원이 할인됐고 걸었을 때는 한 건에 3천 원만 할인됐다.](../images/promotion-7-2-orders.svg)

`checkoutCoupons()`로 걸러 낼 수 있는 건 조회 시점에 이미 사용한 쿠폰이다. 조회를 마치고 주문을 저장하는 사이에 다른 요청도 같은 검사를 통과할 수 있다. **이때 두 번째 주문을 막은 건 `orders.coupon_id`의 유니크 키였다.**

B는 별개의 주문에 A가 이미 쓴 쿠폰을 적용하려 했으니 거절하는 게 맞다. 그런데 A의 주문은 접수됐어도 구매자가 응답을 받지 못해 **A의 요청을 그대로 다시 보낼 수 있다.**

[7편-3](promotion-order-retry.md)에서는 이때 이미 사용한 쿠폰이라는 안내 대신 처음 접수한 주문 번호를 돌려주도록 했다.
