---
title: "가상 프로모션 서비스 구현기 - 3"
summary: "흐름"
series: promotion
tags: ["Spring Boot", "Spring Data JPA", "주문 취소"]
draft: false
date: 2026-11-29
order: 3
---

[지난 글](promotion-db-schema.md)에서는 티셔츠 두 장을 한 번에 사면 주문 한 건과 주문 항목 두 줄이 남도록 DB를 설계했다. 이번에는 그 구조에 화면을 붙였다. Spring Boot에서 주문과 취소 요청을 처리하고, Thymeleaf로 구매자와 판매자가 각자 필요한 내역을 볼 수 있게 했다.

![구매자 buyer01의 첫 화면. Shop에 테스트 의류점의 검정 티셔츠 M과 L이 보이고 두 수량은 모두 0이다.](../images/promotion-3-buyer-home.webp)

구매자 `buyer01`로 로그인하면 **Shop**이 열린다. 여기서 같은 판매처의 상품을 골라 수량을 입력하고 주문한다. 상단의 **My orders**를 누르면 같은 화면 아래의 내 주문 목록으로 이동한다. 어떤 상품을 몇 개 샀는지 확인하고, 접수된 주문을 통째로 취소할 수 있다.

![판매자 seller01의 첫 화면. Store orders가 선택돼 있고 아직 판매처에 들어온 주문이 없다.](../images/promotion-3-seller-home.webp)

테스트 의류점 담당자 `seller01`의 첫 화면은 **Store orders**다. 지금은 목록이 비어 있다. 주문이 들어오면 여기서 주문별 상태와 금액을 보고, **Order items**에서 그 주문에 담긴 상품과 수량을 확인한다. **Cancellation records**에는 누가 어떤 주문을 왜 취소했는지가 남는다.

두 화면을 열어 둔 채 구매자 화면으로 돌아왔다. 검정 티셔츠 M과 L을 한 장씩 주문했다가 취소하면, 방금까지 비어 있던 판매자 목록에는 어떤 기록이 남을까?

## 티셔츠 두 장에 주문 번호는 하나

**Shop**에서 검정 티셔츠 M과 L의 수량을 1개씩 입력했다. 한 장에 2만 원이어서 **Order total**에 ₩40,000이 표시됐다.

![Shop에서 검정 티셔츠 M과 L을 한 장씩 선택하자 Place order 옆에 Order total ₩40,000이 표시됐다.](../images/promotion-3-select.webp)

**Place order**를 누르자 **My orders**에 **Order #1**이 생겼다. 상태는 **Accepted**(접수), 금액은 40,000원이고 그 아래에 M 1개와 L 1개가 한 줄씩 표시됐다.

![buyer01의 My orders. Order #1은 Accepted 상태이며 검정 티셔츠 M과 L 한 장씩, 총 40,000원이 표시돼 있다.](../images/promotion-3-buyer-order.webp)

이때 서버는 먼저 두 SKU가 같은 판매처에서 여전히 판매 중인지, 구매자가 본 단가가 지금도 같은지 확인한다. 가격이 달라졌다면 새 가격을 확인하도록 주문을 돌려보낸다. 이번에는 두 단가 모두 2만 원이어서 `orders`에 4만 원짜리 주문 한 건을, `order_items`에 상품명과 단가, 수량을 두 줄로 저장했다. 이 작업을 한 트랜잭션으로 묶어 상품 한 줄만 빠진 주문이 남지 않도록 했다.

## 판매자 화면에서 찾은 주문 1번

`seller01`로 열어 둔 **Store orders**를 새로고침했다. 비어 있던 표에 `id`가 1인 행이 생겼다. 구매자 화면에서 본 것과 같은 주문 번호다. 상태는 **Accepted**이고, 상품 합계와 최종 금액은 모두 4만 원이다. 이번 주문의 할인액과 배송비는 각각 0원이다.

![seller01의 Store orders. id가 1인 주문의 상태는 Accepted이고 최종 금액은 40000이다.](../images/promotion-3-seller-accepted.webp)

여기서 지난 글의 `merchant_members`를 사용했다. 구매자 화면은 누가 주문했는지를 기준으로 조회하고, 판매자 화면은 로그인한 담당자가 어느 판매처에 소속돼 있는지를 기준으로 조회한다. 두 계정이 서로 다른 화면에서 같은 1번을 보는 이유는 `buyer01`이 `seller01`의 소속 판매처인 테스트 의류점에 주문했기 때문이다.

## 구매자가 취소한 뒤 판매자 목록을 다시 열면

구매자 화면의 **My orders**에서 1번 주문의 **Cancel order**를 누르고 취소를 확인했다. 주문에 담긴 M과 L이 함께 취소됐다. 상태는 **Cancelled**(취소)로 바뀌었고, 두 상품과 수량은 그대로 남았다. 금액에는 **Original total ₩40,000**이라고 표시돼 주문 당시 금액임을 알 수 있었다.

![buyer01의 My orders. Order #1의 상태가 Cancelled로 바뀌고 Original total ₩40,000과 티셔츠 두 장의 내역이 남아 있다.](../images/promotion-3-buyer-cancelled.webp)

판매자 탭에서 **Store orders**를 새로고침하자 1번 행의 상태가 **Accepted**에서 **Cancelled**로 바뀌었다. 주문 번호와 주문 시각, 최종 금액은 취소 전과 같았다.

![seller01의 Store orders에서 주문 1번의 상태가 Cancelled로 바뀌었다. 주문 시각과 최종 금액은 접수 때와 같다.](../images/promotion-3-seller-cancelled.webp)

판매자 메뉴에서 **Cancellation records**도 열어 봤다. 주문 1번에 연결된 행은 한 건이었고, 사유에는 ‘구매자 요청’이 남았다. 구매자가 취소하면 서버는 본인의 주문인지 확인하고 주문 행을 잠근다. 접수 상태일 때만 `order_cancellations`에 이력을 남기고 `orders.status`를 `CANCELLED`로 바꾼다. 두 변경은 함께 확정된다. 같은 요청이 다시 도착해도 이미 취소된 주문에는 이력을 추가하지 않는다.

이번에 남은 기록은 **언제 4만 원어치를 주문했고, 그 주문을 언제 취소했는지**다. 여기에 3천 원 쿠폰을 붙이면 구매자가 주문할 때 보는 금액은 3만 7천 원이 된다. 그때부터는 판매자도 이 주문으로 할인 비용이 얼마 발생했고, 취소한 날에는 얼마가 차감됐는지 확인할 수 있어야 하고 구분할 수 있어야한다.
