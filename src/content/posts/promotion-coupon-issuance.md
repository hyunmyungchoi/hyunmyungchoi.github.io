---
title: "가상 프로모션 서비스 구현기 - 6-1"
summary: "행사를 중단한 뒤 두 구매자의 쿠폰함"
series: promotion
tags: ["쿠폰 발급", "행사 중단", "쿠폰 유효기간"]
draft: false
date: 2026-12-09
order: 6
---

[5편](promotion-discount-preview.md)에서 검정 티셔츠 M과 L을 한 장씩 담으니 결제 예정액이 4만 원에서 3만 7천 원으로 줄었다. 이번에는 이 3천 원 할인 행사를 공개하고 [1편](promotion-start.md)에서 예로 든 상황을 재현해 봤다. 두 구매자 중 한 명만 쿠폰을 받은 상태에서 행사를 중단했다.

## 쿠폰을 받자 날짜가 바뀌었다

`seller01`로 로그인해 **Promotions**에서 검정 티셔츠 행사를 열었다. **Publish promotion**을 누르자 `ACTIVE`와 `Coupons issued: 0`이 표시됐다.

![판매자가 검정 티셔츠 3천 원 할인 행사를 공개한 직후 ACTIVE와 Coupons issued 0이 표시된다.](../images/promotion-6-seller-active.jpg)

<details>
<summary>공개 전 행사 초안 보기</summary>

![최소 대상 금액을 3만 원으로 정한 행사 초안과 Publish promotion 버튼](../images/promotion-6-seller-draft.jpg)

</details>

`buyer01`로 **Coupons**를 열었다. **Get coupon** 버튼 위에는 12월 13일 0시 전까지 쿠폰을 받을 수 있다고 적혀 있었다.

![검정 티셔츠 M과 L이 대상인 쿠폰에 Claim before 2026-12-13 00:00:00 KST가 표시된다.](../images/promotion-6-buyer-available.jpg)

버튼을 누르자 1번 쿠폰이 생겼다. 그런데 방금까지 13일이던 날짜가 **10일**로 바뀌었다.

![발급된 1번 쿠폰에 Expires at 2026-12-10 22:50:22 KST가 표시된다.](../images/promotion-6-buyer-issued.jpg)

날짜 앞의 문구도 달라졌다. **Claim before**는 행사에서 새 쿠폰을 받을 수 있는 기한이고, **Expires at**은 내가 받은 쿠폰을 쓸 수 있는 기한이다. 12월 9일 밤에 받은 쿠폰은 발급 시점부터 24시간 뒤인 **12월 10일 22시 50분 22초**에 만료된다.

## 행사를 중단한 뒤 한 사람에게만 남은 쿠폰

판매자 화면에서 발급 수가 1로 바뀐 걸 확인하고 **Stop promotion**을 눌렀다. 행사 상태는 `STOPPED`로 바뀌었고 발급 수는 여전히 1이었다.

<details>
<summary>중단 사유를 입력한 화면 보기</summary>

![판매자가 중단 사유에 행사 일정 변경으로 신규 발급 조기 종료라고 입력했다.](../images/promotion-6-seller-stop.jpg)

</details>

![행사 중단 직후 판매자 화면에 STOPPED와 Coupons issued 1이 표시된다.](../images/promotion-6-seller-stopped.jpg)

`buyer01`의 쿠폰함에는 **1번 쿠폰**이 남아 있었다. 만료 시각도 **12월 10일 22시 50분 22초**로 초 단위까지 같았다.

![행사 중단 뒤에도 buyer01의 1번 쿠폰에 발급 당시와 같은 만료 시각이 표시된다.](../images/promotion-6-buyer-retained.jpg)

아직 쿠폰을 받지 않은 `buyer02`로 같은 메뉴를 열었다. 검정 티셔츠 행사 대신 `No coupons available.`이라는 안내가 떴다.

![buyer02의 쿠폰함에는 새로 받을 수 있는 쿠폰이 없다.](../images/promotion-6-buyer-empty.jpg)

**행사를 중단하면 신규 발급은 멈추고, 이미 받은 쿠폰의 만료 시각은 그대로다.**

이번에는 발급이 끝날 때까지 기다렸다가 행사를 중단했다. 다음 편에서는 구매자가 발급 버튼을 누른 뒤 쿠폰이 저장되기 전에 행사를 중단해 본다.
