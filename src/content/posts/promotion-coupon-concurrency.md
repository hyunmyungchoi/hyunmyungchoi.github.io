---
title: "가상 프로모션 서비스 구현기 - 6-2"
summary: "쿠폰 발급보다 행사 중단 시각이 2분 먼저 찍힌 이유"
series: promotion
tags: ["쿠폰 발급", "동시성", "트랜잭션", "PostgreSQL"]
draft: false
date: 2026-12-20
order: 6
---

[6편-1](promotion-coupon-issuance.md)에서는 구매자가 쿠폰을 받은 뒤 판매자가 행사를 중단했다. 이번에는 `buyer01`이 **Get coupon**을 누르고 응답을 기다리는 사이에 `seller01`이 **Stop promotion**을 눌렀다.

구매자는 행사 중에 신청했으니 쿠폰을 기대할 만하다. 판매자 입장에선 중단을 마친 뒤 발급 수가 늘어나면 곤란하다. [보충자료 8쪽의 BR-13](../attachments/promotion-operations-client-supplement-v1.1.pdf)에 따르면 기준은 **두 요청의 DB 커밋 순서**다. 중단이 먼저라면 이미 들어온 발급 요청도 거절해야 한다.

## 발급 수가 0일 때 행사를 중단했다

Edge에서 판매자로 로그인하니 구매자 탭까지 판매자 계정으로 바뀌었다. 두 탭이 [세션 쿠키를 공유](https://velog.io/@hyunmyungchoi/동시성-테스트를-준비하다가-다시-공부한-쿠키와-세션)해서, 구매자는 `localhost:8080`, 판매자는 `127.0.0.1:8080`으로 접속했다.

[제안요청서 9쪽의 T-17A](../attachments/promotion-operations-rfp-v1.1.pdf)처럼 행사 중단을 먼저 확정하려고 `CouponService.issue()`에 중단점을 걸었다. 구매자가 행사 정보를 읽고 쿠폰을 만들기 직전이다.

![VS Code에서 CouponService.issue()의 59번째 줄에 있는 쿠폰 생성문에 중단점을 걸었다.](../images/promotion-6-issue-breakpoint.png)

구매자 요청을 멈춰 둔 채 판매자 탭에서 행사를 중단했다.

![판매자 화면에 STOPPED와 Coupons issued: 0이 표시됐다.](../images/promotion-6-stop-before-issue.png)

**F5를 누르자 구매자에게 쿠폰이 한 장 발급됐다.**

`@Transactional`이 붙어 있으니 발급이 끝날 때까지 판매자가 기다릴 줄 알았다. 그런데 PostgreSQL에서는 [일반 SELECT가 같은 행의 UPDATE를 막지 않는다](https://www.postgresql.org/docs/16/mvcc-intro.html).

중단점을 걸었던 줄을 다시 봤다. `clock.instant()`는 F5를 누른 뒤의 시각을 읽었지만, `promotion`은 행사 중단 전에 읽어 둔 객체였다. 그 안의 `stoppedAt`은 여전히 비어 있었다.

## 판매자 쪽 조회에서만 잠금을 빼 봤다

5번 행사에서는 구매자와 판매자 모두 행사 조회에 `PESSIMISTIC_WRITE`를 적용했다. 구매자가 `promotion_drafts`의 행사 한 건을 잠근 뒤 발급을 잠시 멈췄다. 이번에는 판매자가 중단 버튼을 눌러도 완료 안내가 뜨지 않았다.

PostgreSQL의 `pg_stat_activity`에서 대기 중인 판매자의 쿼리를 펼쳤다. 조회문 끝에 [FOR NO KEY UPDATE](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS)가 붙어 있었다.

![5번 행사에서 대기 중인 판매자의 SELECT는 판매처와 행사 ID를 조건으로 조회하고 for no key update of pd1_0으로 끝난다.](../images/promotion-6-stop-select.png)

판매자는 **`SELECT`에서 기다리고 있었다.** 구매자가 이미 행사를 잠갔으니 판매자는 어차피 `UPDATE`를 실행할 때 기다릴 텐데, 굳이 조회할 때부터 잠글 필요가 있나 싶었다.

6번 행사에서는 판매자 쪽만 일반 조회로 바꿨다. 조회는 바로 끝났고 예상대로 **`UPDATE`에서 기다렸다.**

<details>
<summary>두 행사에서 판매자가 기다린 SQL과 구매자 세션 번호 보기</summary>

5번 행사에서는 판매자 세션 `2613`이 `SELECT`에서 구매자 세션 `2612`를 기다렸다.

![판매자 세션 2613의 wait_event_type은 Lock이고 blocking_pids는 2612다.](../images/promotion-6-lock-select.png)

6번 행사에서는 판매자 세션 `2687`이 `UPDATE`에서 구매자 세션 `2686`을 기다렸다.

![구매자 세션 2686은 idle in transaction 상태이고 판매자 세션 2687의 UPDATE가 잠금을 기다린다.](../images/promotion-6-lock-update.png)

두 실험 모두 구매자가 먼저 잠금을 얻었다. 잠금 적용 후 중단이 먼저 확정되는 경우(T-17A)는 아직 검증하지 않았다. 이때는 구매자 요청을 행사 조회 전에 멈춰야 한다.

</details>

두 번 다 쿠폰 발급이 먼저 커밋되고 행사가 중단됐다. 쿠폰도 한 장씩 남았다. 여기까지만 봤다면 판매자 쪽 조회 잠금은 빼 뒀을 것 같다.

## 중단 시각이 2분 먼저 찍혔다

DB에 저장된 발급 시각과 중단 시각을 비교했다. 6번 행사만 순서가 뒤집혀 있었다. (2026년 12월 20일 한국 시각)

| 행사 | 판매자가 기다린 SQL | 쿠폰 발급 시각 | 행사 중단 시각 |
|---|---|---|---|
| 5번 | SELECT | 17:50:21.834899 | 17:50:21.856879 |
| 6번 | UPDATE | **18:02:09.390793** | **17:59:57.438486** |

`PromotionService.stop()`에서 중단 시각을 정하는 줄을 찾았다. 행사 조회와 버전 검사를 마치면 `clock.instant()`로 시각을 한 번 구해 행사와 중단 이력에 함께 쓴다.

![6번 행사의 stop() 메서드에서 조회와 버전 확인 후 구한 now를 PromotionEvent.stopped와 draft.stop에 전달한다.](../images/promotion-6-stop-clock.png)

5번은 `SELECT`에서 기다린 뒤에야 `clock.instant()`를 호출했다. 6번은 이미 17시 59분 57초를 `now`에 담아 둔 채 `UPDATE`에서 기다렸다. 디버거로 발급을 2분 넘게 멈춰 뒀어도 `now`는 그대로였다.

이 두 시각만 보고 판단했다면 처음의 발급 오류가 재현됐다고 생각했을 것이다. **앱이 시각을 읽은 순서와 DB에 커밋된 순서가 달랐다.** 어느 쿼리가 기다렸는지 확인하고 나서야 둘을 구분할 수 있었다.

중단 이력을 볼 때마다 당시의 쿼리까지 찾아볼 수는 없다. 그래서 지금 구조에선 판매자도 행사 조회에서 잠금을 얻은 뒤 중단 시각을 정하는 편이 낫다고 봤다.
