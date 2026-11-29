---
title: "가상 프로모션 서비스 구현기 - 3"
summary: "검정 티셔츠 두 장을 주문하고 전체 취소하면 판매자에게는 어떻게 보일까?"
series: promotion
tags: ["Spring Boot", "Spring Data JPA", "주문 취소"]
draft: false
date: 2026-11-29
order: 3
---

지난 글에서는 검정 티셔츠 M과 L을 한 장씩 사면 주문은 한 건, 주문 항목은 두 줄로 남도록 테이블을 설계했다. 그때는 관리 화면에서 주문을 만들고 주문 번호를 복사해 상품을 한 줄씩 등록했다. 이번에는 그 주문을 넣는 구매자와 주문을 받는 판매자의 화면을 만들었다.

구매자 `buyer01`로 로그인하면 **Shop**이 열린다. 같은 판매처에서 파는 상품이 한데 모여 있어 사이즈별로 수량을 고를 수 있다. 화면 위의 **My orders**를 누르면 같은 페이지 아래에서 내가 넣은 주문을 확인할 수 있다.

![buyer01의 첫 화면. Shop에는 테스트 의류점의 검정 티셔츠 M과 L이 있고, 상단에는 Shop과 My orders 메뉴가 있다.](../images/promotion-3-buyer-home.webp)

테스트 의류점의 판매자 `seller01`로 로그인하면 **Store orders**가 먼저 열린다. 여기에는 내 판매처에 들어온 주문이 최신순으로 표시된다. 아직 아무도 주문하지 않아서 목록은 비어 있다.

![seller01의 첫 화면. Store orders 메뉴가 선택돼 있고 목록에는 No store orders yet.이라고 표시된다.](../images/promotion-3-seller-home.webp)

이 목록을 열어 둔 채 구매자 화면으로 돌아갔다. 티셔츠 두 장을 주문한 뒤 그 주문을 통째로 취소하면, 판매자가 보고 있던 목록에는 무엇이 남을까?

## 티셔츠 두 장에 주문 번호는 하나

검정 티셔츠 M과 L은 한 장에 2만 원이다. **Shop**에서 수량을 각각 1로 바꾸자 주문 합계가 4만 원이 됐다.

![M과 L의 수량을 각각 1로 입력한 주문서. Order total은 40,000원이다.](../images/promotion-3-select.webp)

**Place order**를 누른 뒤 **My orders**를 열었다. **Order #1** 아래에 M 한 장과 L 한 장이 각각 한 줄씩 표시됐다. 주문 상태는 **Accepted**, 합계는 4만 원이었다.

![My orders에 표시된 Order #1. 검정 티셔츠 M과 L이 각각 한 장이고 상태는 Accepted이다.](../images/promotion-3-buyer-order.webp)

이때 서버는 먼저 두 SKU가 같은 판매처에서 여전히 판매 중인지, 구매자가 본 단가가 지금도 같은지 확인한다. 가격이 달라졌다면 새 가격을 확인하도록 주문을 돌려보낸다. 이번에는 두 단가 모두 2만 원이어서 `orders`에 4만 원짜리 주문 한 건을, `order_items`에 상품명과 단가, 수량을 두 줄로 저장했다. 이 작업을 한 트랜잭션으로 묶어 상품 한 줄만 빠진 주문이 남지 않도록 했다.

## 판매자 화면에서 찾은 주문 1번

판매자 탭에서 **Store orders**를 새로고침했다. 방금까지 비어 있던 목록에 1번 주문이 나타났다. 상태는 구매자 화면과 같은 **Accepted**였다. 할인과 배송비가 없어 상품 합계와 최종 금액은 모두 4만 원이었다.

![seller01의 Store orders. 1번 주문 한 건이 보이고 상태는 Accepted, 최종 금액은 40000이다.](../images/promotion-3-seller-accepted.webp)

두 목록은 같은 주문을 서로 다른 기준으로 조회한다. **My orders**는 주문의 구매자 ID가 `buyer01`의 ID와 일치하는지 본다. **Store orders**는 지난 글에서 만든 `merchant_members`를 통해 `seller01`의 소속 판매처를 확인한다. 이 주문은 테스트 의류점에 들어왔기 때문에 양쪽에 모두 보인다.

## 구매자가 취소한 뒤 판매자 목록을 다시 열면

구매자 화면에서 1번 주문의 **Cancel order**를 누르고 취소를 확인했다. M과 L이 함께 취소되면서 주문 상태가 **Cancelled**로 바뀌었다. 두 상품과 수량은 그대로 남았고, 4만 원 옆에는 주문 당시 금액을 뜻하는 **Original total**이 붙었다.

![구매자의 취소 결과. Order #1에 Cancelled와 Original total ₩40,000이 표시되고 두 상품의 수량도 그대로 남아 있다.](../images/promotion-3-buyer-cancelled.webp)

판매자 탭을 다시 새로고침했다. **1번 주문은 목록에 그대로 있었고, 상태만 Accepted에서 Cancelled로 바뀌었다.** 주문 번호와 주문 시각, 최종 금액은 취소 전과 같았다.

![seller01이 새로고침한 Store orders. 같은 1번 주문의 상태가 Cancelled로 바뀌었다.](../images/promotion-3-seller-cancelled.webp)

판매자 메뉴에서 **Cancellation records**도 열어 봤다. 주문 1번에 연결된 행은 한 건이었고, 사유에는 ‘구매자 요청’이 남았다. 구매자가 취소하면 서버는 본인의 주문인지 확인하고 주문 행을 잠근다. 접수 상태일 때만 `order_cancellations`에 이력을 남기고 `orders.status`를 `CANCELLED`로 바꾼다. 두 변경은 함께 확정된다. 같은 요청이 다시 도착해도 이미 취소된 주문에는 이력을 추가하지 않는다.

이번에 남은 기록은 **언제 4만 원어치를 주문했고, 그 주문을 언제 취소했는지**다. 여기에 3천 원 쿠폰을 붙이면 구매자가 주문할 때 보는 금액은 3만 7천 원이 된다. 그때부터는 판매자도 이 주문으로 할인 비용이 얼마 발생했고, 취소한 날에는 얼마가 차감됐는지 확인할 수 있어야 한다.

다음 편에서는 로컬에서 실행하던 앱을 JAR로 빌드해 새 VM에 배포하고, 기존 PostgreSQL에 연결한다. 배포 전후에 `buyer01`의 **My orders**와 `seller01`의 **Cancellation records**를 열어 같은 주문 번호로 주문 내역과 취소 이력이 그대로 보이는지 확인한다.
