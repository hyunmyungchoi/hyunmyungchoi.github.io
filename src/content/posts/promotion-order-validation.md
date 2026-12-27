---
title: "가상 프로모션 서비스 구현 - 7-4"
summary: "주문을 확정할 때 상품별 수량과 단가를 대조하고 미리보기와 쿠폰의 만료 시각을 따로 검사했다."
series: promotion
tags: ["Java", "JUnit"]
draft: false
date: 2026-12-26
order: 7
---

[지난 편](promotion-order-retry.md)에서는 이미 접수한 주문을 찾았다. 이번엔 **첫 주문을 확정할 때** 구매자가 미리 본 조건이 그대로인지 검증했다.

## 같은 금액에 다른 상품

검정 티셔츠는 M과 L 모두 한 장에 2만 원이다. 3천 원짜리 쿠폰을 쓰면 한 장씩 담아도 M만 두 장 담아도 3만 7천 원이다.

| M과 L 한 장씩 미리보기 | M 두 장으로 변경 |
|---|---|
| ![쿠폰 적용 후 결제 예정액 3만 7천 원](../images/promotion-7-4-ml.jpg) | ![수량 변경 후 미리보기와 주문 버튼이 사라진 화면](../images/promotion-7-4-after-edit.jpg) |

수량이 바뀌면 주문 버튼을 숨겼다. 테스트 도구로 요청 번호는 그대로 두고 수량만 M 두 장으로 바꿔 보내자 서버가 주문을 거절했다.

![상품 구성이 달라 다시 미리 보라는 안내](../images/promotion-7-4-changed.jpg)

합계만으로는 구분할 수 없어 `OrderPreview.checkSelection()`에서 [상품별 수량](../attachments/promotion-operations-client-supplement-v1.1.pdf)까지 비교했다.

![M 두 장으로 다시 미리 봐도 결제 예정액은 3만 7천 원이다.](../images/promotion-7-4-mm.jpg)

## 미리보기 만료 시점

[BR-10](../attachments/promotion-operations-client-supplement-v1.1.pdf)에 따라 미리 본 지 **5분 미만**일 때만 주문을 받았다. 두 계정으로 M 두 장을 각각 미리 보고 테스트 시계를 조정했다.

| 4분 59초 뒤 접수 (`buyer02`) | 5분 뒤 거절 (`buyer03`) |
|---|---|
| ![2번 쿠폰으로 2번 주문 접수](../images/promotion-7-4-accepted.jpg) | ![미리보기 만료 안내](../images/promotion-7-4-timeout.jpg) |

## 가격이 바뀌면 다시 확인받는다

M과 L을 한 장씩 미리 본 뒤 테스트 DB에서 M 가격을 2만 1천 원으로 올렸다. 요청에도 새 단가를 넣었지만 구매자가 확인한 가격은 여전히 2만 원이었다.

`PurchaseService.placeOrder()`는 미리 볼 때 저장한 단가와 현재 판매가를 비교해 주문을 거절했다.

| 가격 변경으로 거절 | 다시 미리 본 금액은 3만 8천 원 |
|---|---|
| ![가격 변경으로 주문 거절](../images/promotion-7-4-price.jpg) | ![3천 원 할인 후 결제 예정액 3만 8천 원](../images/promotion-7-4-new-price.jpg) |

## 쿠폰 만료 시점

M 가격을 2만 원으로 되돌렸다. 한국 시각 오전 9시 59분 59초에 `buyer03`의 쿠폰을 적용하니 3만 7천 원이었다. 1초 뒤인 10시 정각에는 [발급 후 24시간](../attachments/promotion-operations-client-supplement-v1.1.pdf)이 돼 주문이 거절됐다.

![3번 쿠폰은 1월 2일 오전 10시에 만료된다.](../images/promotion-7-4-coupon.jpg)

![쿠폰 만료로 주문 거절](../images/promotion-7-4-expired.jpg)

**미리보기가 유효해도 가격과 쿠폰은 예약되지 않는다.** DB에서 확인한 `buyer03`의 주문은 0건이었다.

다음 편에서는 주문을 하루 뒤에 취소하고 판매자 비용 내역을 비교한다.
