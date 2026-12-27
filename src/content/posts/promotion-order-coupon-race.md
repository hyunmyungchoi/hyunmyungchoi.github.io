---
title: "가상 프로모션 서비스 구현 - 7-2"
summary: "두 탭에서 주문을 확정하기 직전에 같은 쿠폰을 조회했다. 두 번 다 미사용이었다. 테스트 DB에서 유일 제약을 빼고 주문을 확정해 보니 3천 원짜리 쿠폰 한 장으로 6천 원이 할인됐다."
series: promotion
tags: ["PostgreSQL", "JUnit"]
draft: false
date: 2026-12-26
order: 7
---

[제안요청서의 T-07](../attachments/promotion-operations-rfp-v1.1.pdf)을 처음 읽었을 때는 같은 쿠폰으로 주문 두 건을 동시에 넣는다는 상황이 잘 그려지지 않았다.

[7편-1](promotion-order-coupon.md)에서 2번 쿠폰으로 주문하고 나니 다음 주문에서 고를 수 있는 건 1번뿐이었다. 주문을 취소해도 2번은 돌아오지 않았다.

![7편-1 마지막에 확인한 쿠폰함. 검정 티셔츠 할인 2번은 1번 주문에 썼고 겨울맞이 할인 1번은 아직 남아 있다.](../images/promotion-7-1-used.jpg)

## 주문을 확정하기 전에 탭을 하나 더 열었다

실제 국세 업무 프로젝트를 할 때 우리 개발팀은 탭 하나에서 업무를 처음부터 끝까지 처리하는 식으로 테스트했다. 그런데 고객사 담당자들은 같은 업무 화면을 여러 탭에 띄워 놓고 작업하는 경우가 많았다. 그러다 보니 개발팀이 테스트할 때는 발견하지 못한 문제가 실제 운영 중에 종종 발생했다.

돌이켜 보니 나도 이번에 똑같이 테스트하고 있었다. 지난 편에서 쿠폰 목록을 다시 열어 본 건 **첫 주문을 끝낸 뒤**였다. 주문을 확정하기 전에 다른 탭에서도 같은 쿠폰을 골라 두는 경우는 생각하지 못했다.

로컬 PostgreSQL 16에 지난 편에서 취소한 주문과 남은 쿠폰을 똑같이 만들어 뒀다. 이번에는 `buyer01`로 로그인한 뒤 고객사 담당자들처럼 **Shop**을 두 탭에 열었다.

나중에 주문 내역만 보고도 어느 탭에서 보낸 주문인지 알 수 있게 **탭 A에는 검정 티셔츠 M과 L을 한 장씩 담고 탭 B에는 M만 두 장 담았다.**

A에서 1번 쿠폰인 **겨울맞이 할인**을 고르고 **Preview order**를 눌렀다. A에서 주문을 확정하기 전에 B로 넘어가 같은 쿠폰을 고르고 **Preview order**를 눌렀다.

| 탭 A에서 M과 L 한 장씩 | 탭 B에서 M 두 장 |
|---|---|
| ![탭 A에서 M과 L을 한 장씩 담고 겨울맞이 할인을 골랐다. 결제 예정액은 3만 7천 원이다.](../images/promotion-7-2-tab-a.jpg) | ![탭 B에서도 겨울맞이 할인을 골랐다. M이 두 장이고 L은 0장이다. 결제 예정액은 3만 7천 원이다.](../images/promotion-7-2-tab-b.jpg) |

두 탭 모두 같은 쿠폰으로 3천 원을 할인받아 결제 예정액이 **3만 7천 원**으로 나왔다. **Place order** 버튼 바로 위에 이런 문구가 있었다.

> Preview valid for 5 minutes. Prices and coupons are not reserved.

[보충자료 BR-10](../attachments/promotion-operations-client-supplement-v1.1.pdf)에 따라 미리보기를 만든 지 5분이 지나면 다시 확인해야 한다. 그동안 A가 쿠폰을 맡아 두는 건 아니다. B에서도 같은 쿠폰을 고를 수 있는 이유다.

## 두 주문을 차례로 보내 봤다

[보충자료 BR-09](../attachments/promotion-operations-client-supplement-v1.1.pdf)에 따르면 쿠폰 한 장은 한 번만 쓸 수 있다. 두 주문서에 같은 쿠폰을 골라 둘 수는 있어도 **실제로 접수되는 주문은 한 건이어야 한다.** A의 주문이 끝난 뒤에 B를 보낼 때와 두 요청이 겹칠 때를 나눠서 확인했다.

먼저 A에서 **Place order**를 눌러 주문을 확정했다. 그다음 B에서도 **Place order**를 눌렀다. B에서는 주문이 거절됐다. 실험하는 동안 테스트용 시계를 고정해 뒀으니 쿠폰이나 미리보기가 만료될 일은 없었다.

주문을 확정하는 `PurchaseService.placeOrder()`를 열어 봤다.

![PurchaseService.java의 199번째 줄에서 checkoutCoupons로 쿠폰을 다시 조회한다. 할인액을 계산하고 미리보기와 대조한 뒤 208번째 줄에서 orders.save로 주문을 저장한다.](../images/promotion-7-2-checkout-code.png)

199번째 줄의 `checkoutCoupons()`에서 쿠폰을 다시 조회한다. 조회 조건을 따라가 보니 `NOT EXISTS`가 있었다. `orders`에 해당 쿠폰 번호로 접수된 주문이 한 건이라도 있으면 그 쿠폰은 목록에서 빠진다.

B가 조회할 때는 A가 이미 주문을 커밋한 뒤였다. 목록에 1번 쿠폰이 없어서 B는 208번째 줄의 `orders.save()`까지 가지 못했다.

주문 직전에 이렇게 한 번 더 확인하는데 굳이 DB에서도 쿠폰 중복 사용을 막아야 하나 싶었다.

## 3천 원짜리 쿠폰 한 장으로 6천 원이 할인됐다

그래서 테스트 DB에서만 `orders.coupon_id`에 걸어 둔 유일 제약(`UNIQUE`)을 뺐다. 주문 직전에 쿠폰을 다시 조회하는 코드는 그대로 뒀다.

실험할 때마다 DB를 1번 쿠폰을 쓰기 전으로 되돌리고 두 주문서를 새로 만들었다.

이번에는 두 탭에서 **Place order**를 거의 동시에 눌러 보기로 했다. 그런데 아무리 빨리 눌러도 A가 먼저 주문을 끝내 버리면 앞에서 해 본 테스트와 똑같다.

쿠폰을 조회하는 `SELECT`와 주문을 저장하는 `INSERT`는 별개의 SQL이다. 그래서 테스트 DB에 `BEFORE INSERT` 트리거를 달았다. 두 요청 모두 쿠폰 조회를 마치고 주문을 저장하기 직전에 멈추게 했다.

A가 멈춰 있는 동안 B도 1번 쿠폰을 조회했다. 아직 A의 주문이 저장되지 않았으니 B가 봐도 1번 쿠폰을 쓴 주문은 0건이었다.

![유일 제약이 없을 때의 진행 예시. 두 탭 모두 1번 쿠폰을 미사용으로 확인한 뒤 각각 주문을 저장하고 커밋한다.](../images/promotion-7-2-no-unique.svg)

멈춰 둔 두 요청을 함께 풀어 주고 **My orders**를 열어 봤다.

![유일 제약을 뺀 상태에서 3번 주문과 2번 주문이 모두 접수됐다. 두 주문 모두 Coupon #1 applied가 표시된다.](../images/promotion-7-2-two-orders.jpg)

2번 주문에는 M과 L이 한 장씩 있다. 3번 주문에는 M이 두 장이다. 두 주문에 똑같이 **Coupon #1 applied**가 찍혔다. `orders`에서도 두 건의 `coupon_id`가 모두 1이었다. 판매자가 부담한 할인액을 더하니 6천 원이었다.

## 유일 제약을 걸자 한쪽이 기다렸다

DB를 다시 1번 쿠폰을 쓰기 전으로 되돌리고 `orders.coupon_id`에 유일 제약을 걸었다. 두 탭에서 똑같이 주문했더니 이번에는 A만 접수됐다.

어디서 결과가 갈렸는지 보려고 두 탭의 주문을 로컬 앱에서 HTTP 요청 두 건으로 재현했다.

![주문 확정 요청 A와 B는 서로 다른 orderToken을 보낸다. A의 수량은 M 한 장과 L 한 장이고 B는 M 두 장이다. couponId는 둘 다 1이다.](../images/promotion-7-2-post-fields.png)

`quantities[1]`은 M 수량이고 `quantities[2]`는 L 수량이다. **주문 폼 번호(`orderToken`)는 서로 달랐고 쿠폰 번호(`couponId`)는 둘 다 1이었다.**

이번에는 `AFTER INSERT` 트리거를 하나 더 달았다. A가 `orders`에 주문을 넣고 아직 커밋하지 않은 상태에서 멈췄다. 그사이 B가 같은 쿠폰 번호로 주문을 넣으려 했다.

`pg_stat_activity`에서 두 연결의 대기 사유를 확인하고 `pg_blocking_pids()`로 어느 연결을 기다리는지 조회했다.

![주문을 넣기 전에는 두 연결이 모두 테스트용 잠금에서 대기한다. A가 주문을 넣은 뒤 B의 연결 10048은 transactionid 대기로 바뀌고 blocked_by에 A의 연결 번호 56452가 찍힌다.](../images/promotion-7-2-pg-wait.png)

위쪽은 두 요청 모두 쿠폰 조회를 통과한 시점이다. `advisory`는 주문을 넣기 전에 두 요청을 멈춰 두려고 내가 건 테스트용 잠금이다.

아래쪽은 A가 주문을 넣은 뒤다. B의 테스트용 잠금을 풀었는데도 B는 여전히 기다리고 있었다. 대기 사유는 `transactionid`로 바뀌었고 `blocked_by`에는 A의 연결 번호인 `56452`가 찍혔다.

A가 롤백하면 B는 1번 쿠폰을 쓸 수 있다. 그래서 [PostgreSQL은 A의 트랜잭션이 끝날 때까지 기다린다](https://www.postgresql.org/docs/16/index-unique-checks.html).

테스트용 잠금을 풀고 A가 주문을 커밋하자 B의 요청에서 중복 키 오류(`23505`)가 났다.

![Hibernate 로그에 SQLState 23505와 유일 제약 이름 uq_orders_coupon_id가 찍혔다. 중복된 값은 coupon_id 1이다.](../images/promotion-7-2-duplicate-key.png)

B의 주문은 `uq_orders_coupon_id` 제약에 걸려 롤백됐다. 두 탭에서는 각각 이런 안내가 떴다.

![탭 A의 주문 접수 안내. Order #2 was accepted.](../images/promotion-7-2-accepted.jpg)

![탭 B에 이미 사용한 쿠폰이라는 안내가 떴다. This coupon has already been used.](../images/promotion-7-2-rejected.jpg)

혹시 B의 주문이 쿠폰만 빠진 채 4만 원에 접수됐을까 봐 테스트 DB에서 주문을 전부 조회했다.

![주문 테이블에는 2번 쿠폰을 썼다가 취소한 1번 주문과 1번 쿠폰을 사용해 접수한 2번 주문만 남았다.](../images/promotion-7-2-query-result.png)

**My orders**에서 새로 들어온 2번 주문의 상품을 확인했다. M과 L이 한 장씩이었다.

![My orders에 M과 L을 한 장씩 주문한 2번과 지난 편에서 취소한 1번만 남았다.](../images/promotion-7-2-my-orders.jpg)

유일 제약을 걸기 전과 후에 1번 쿠폰으로 접수된 주문을 비교했다.

![1번 쿠폰을 쓴 주문을 비교했다. 유일 제약을 뺐을 때는 두 건에 6천 원이 할인됐고 걸었을 때는 한 건에 3천 원만 할인됐다.](../images/promotion-7-2-orders.svg)

다시 보니 **두 번 다 조회 결과는 맞았다.** A와 B가 각각 조회한 순간에는 1번 쿠폰을 쓴 주문이 없었다. 그런데 조회를 마치고 주문을 저장하는 사이에 다른 요청도 같은 쿠폰을 쓸 수 있었다.

차례로 주문했을 때는 `checkoutCoupons()`에서 이미 쓴 쿠폰을 걸러 냈다. **두 요청이 모두 조회를 통과했을 때는 `orders.coupon_id`의 유일 제약이 두 번째 주문을 막았다.**

이번에 두 탭에서 보낸 건 같은 쿠폰을 고른 **서로 다른 주문 두 건**이었다. [7편-3](promotion-order-retry.md)에서는 주문 접수 안내를 놓쳤다고 가정하고 **같은 주문 한 건**을 그대로 다시 보내 봤다.
