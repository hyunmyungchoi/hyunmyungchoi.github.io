---
title: "가상 프로모션 서비스 구현기 - 6-2"
summary: "쿠폰 발급과 행사 중단이 겹칠 때, 양쪽에서 같은 행을 잠근 이유"
series: promotion
tags: ["쿠폰 발급", "동시성", "트랜잭션", "PostgreSQL"]
draft: false
date: 2026-12-20
order: 6
---

[6편-1](promotion-coupon-issuance.md)에서는 쿠폰을 받은 뒤 행사를 중단했다. 이번에는 발급 도중에 행사를 중단해 다음 가설을 검증했다.

> 발급과 중단 메서드에 `@Transactional`을 붙이면 구매자가 행사 상태를 읽은 뒤부터 발급이 끝날 때까지 판매자가 기다릴 것이다.

## 발급과 중단의 기준은 커밋 순서다

[보충자료 8쪽의 BR-13](../attachments/promotion-operations-client-supplement-v1.1.pdf)에 따르면 발급이 먼저 커밋된 쿠폰은 원래 만료 시각까지 유효하다. **중단이 먼저 커밋되면 구매자가 먼저 신청했어도 쿠폰과 발급 성공 이력이 남아서는 안 된다.**

[두 계정의 세션을 분리](https://velog.io/@hyunmyungchoi/동시성-테스트를-준비하다가-다시-공부한-쿠키와-세션)하고 [제안요청서의 T-17A](../attachments/promotion-operations-rfp-v1.1.pdf)에 따라 구매자가 행사 상태를 읽고 쿠폰을 만들기 직전에 실행을 멈췄다.

![CouponService.issue()에서 쿠폰을 생성하는 59번째 줄에 걸어 둔 중단점](../images/promotion-6-issue-breakpoint.png)

판매자가 중단 버튼을 누르자 바로 `STOPPED`가 떴다. 발급 수는 0이었다. **F5로 실행을 재개하자 쿠폰이 한 장 생겼다.**

## 트랜잭션과 행 잠금의 차이

구매자의 발급 요청과 판매자의 중단 요청은 **서로 다른 트랜잭션에서 실행됐다.** [`@Transactional`](https://docs.spring.io/spring-framework/docs/current/javadoc-api/org/springframework/transaction/annotation/Transactional.html)을 적용한 `issue()`에서는 쿠폰과 발급 이력이 [함께 커밋되거나 롤백된다](https://www.postgresql.org/docs/16/tutorial-transactions.html). `stop()`에서는 행사 상태 변경과 중단 이력이 한 묶음이다.

내가 놓친 건 `@Transactional`만으로는 조회한 행사에 [수정을 막는 행 잠금](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS)이 걸리지 않는다는 점이었다. 그래서 발급 요청이 중단점에 멈춰 있는 동안에도 판매자는 행사 중단을 먼저 커밋할 수 있었다.

PostgreSQL은 [MVCC(Multi-Version Concurrency Control)](https://www.postgresql.org/docs/16/mvcc-intro.html)로 한 행의 여러 버전을 관리한다. 다른 트랜잭션이 행을 수정하는 중에도 일반 조회는 이전에 커밋된 버전을 읽을 수 있다.

- 일반 `SELECT`는 다른 트랜잭션의 `UPDATE`나 `SELECT FOR UPDATE`를 막지 않는다.
- `SELECT FOR UPDATE`로 행을 잠그면 같은 행의 `UPDATE`나 또 다른 `SELECT FOR UPDATE`는 잠금이 풀릴 때까지 기다린다.

판매자가 중단 시각을 저장해도 구매자가 일반 `SELECT`로 읽어 둔 객체의 `stoppedAt`은 비어 있었다. **발급 코드는 중단 전에 읽은 값으로 행사가 진행 중이라고 판단했다.**

## 행사 한 건에 비관적 잠금을 건 이유

처음엔 쿠폰을 저장하기 직전에 행사 상태를 한 번 더 조회하면 될 줄 알았다. 그런데 중단점을 마지막 조회 바로 다음 줄에 건다고 생각해 보니, 그때도 판매자는 행사를 중단할 수 있었다.

두 메서드에 [`synchronized`](https://docs.oracle.com/javase/specs/jls/se17/html/jls-17.html#jls-17.1)를 붙여도 발급은 `CouponService`, 중단은 `PromotionService`에서 처리하니 서로 다른 객체를 잠근다.

행사 엔티티에 이미 `@Version`이 있어 [낙관적 잠금](https://jakarta.ee/specifications/persistence/3.2/jakarta-persistence-spec-3.2)도 검토했다. 하지만 발급할 때는 행사 정보를 읽고 쿠폰과 이력만 추가한다. 그래서 발급 쪽에서 행사 버전을 따로 검증하고 충돌이 났을 때의 처리도 정해야 했다.

**쿠폰은 아직 없지만 발급과 중단은 모두 `promotion_drafts`에서 같은 행사를 읽는다.** 한쪽이 처리를 마친 뒤 다른 쪽이 그 결과를 보고 판단할 수 있도록, 이 한 행을 조회할 때 비관적 잠금을 걸기로 했다.

## 잠금 위치와 순서를 바꾼 세 가지 실험

먼저 구매자의 `findById()`와 판매자의 `lockManaged()`에 `@Lock(LockModeType.PESSIMISTIC_WRITE)`를 붙였다.

![판매자가 관리하는 행사 한 건을 조회하는 lockManaged()에 @Lock(LockModeType.PESSIMISTIC_WRITE)를 적용한 코드](../images/promotion-6-lock-managed.png)

판매자 코드에서 `@Query`는 어떤 행사를 조회할지 정한다. [`@Lock`](https://docs.spring.io/spring-data/jpa/reference/jpa/locking.html)은 이 조회에 적용할 잠금 방식을 지정하는 어노테이션이다. `PESSIMISTIC_WRITE`는 JPA의 비관적 쓰기 잠금 모드다. **행사를 수정하기 전, 조회하는 시점에 이미 해당 행을 잠근다.**

이번 실험에서 Hibernate가 생성한 SQL에는 `FOR NO KEY UPDATE`가 붙었다. 판매자가 먼저 행사를 잠가도 일반 `SELECT`는 가능하다. 구매자의 `findById()`는 같은 잠금을 요청하므로 판매자가 커밋하거나 롤백할 때까지 기다린다.

| 잠금 조회 | 먼저 잠근 쪽 | 대기한 SQL | 결과 |
|---|---|---|---|
| 양쪽 | 구매자 | 판매자 `SELECT` | 1장 발급 후 중단 |
| 구매자만 | 구매자 | 판매자 `UPDATE` | 1장 발급 후 중단 |
| 양쪽 | 판매자 | 구매자 `SELECT` | 중단 후 발급 거절 |

구매자만 잠그자 판매자는 중단 시각을 정한 뒤 `UPDATE`에서 기다렸다. 그동안 디버거로 발급을 멈춰 뒀더니 기록상으로는 중단 2분 뒤에 쿠폰이 나간 것처럼 보였다.

<details>
<summary>구매자가 먼저 잠갔을 때 판매자가 기다린 두 지점</summary>

![5번 행사에서 판매자 세션 2613이 구매자 세션 2612를 기다리는 SELECT](../images/promotion-6-lock-select.png)

![6번 행사에서 판매자 세션 2687이 구매자 세션 2686을 기다리는 UPDATE](../images/promotion-6-lock-update.png)

![판매자 조회 잠금을 뺀 stop()에서 일반 조회 후 구한 now를 행사와 중단 이력에 함께 기록한다.](../images/promotion-6-stop-clock.png)

</details>

마지막에는 판매자 쪽 잠금을 복원하고 판매자가 먼저 행사를 잠근 순간 멈췄다. 발급을 요청한 구매자 세션 `4151`의 `blocking_pids`에 판매자 세션 `4150`이 찍혔다.

![구매자 세션 4151이 판매자 세션 4150의 잠금이 풀리기를 기다린다.](../images/promotion-6-buyer-waits.png)

실행을 재개해 중단을 커밋하자 발급 요청이 거절됐다. **쿠폰과 발급 성공 이력은 모두 0건이었다.**

<details>
<summary>두 요청의 잠금 SQL과 구매자 화면 보기</summary>

![판매자는 행사 ID와 판매처 ID로 행사를 조회하면서 FOR NO KEY UPDATE로 잠갔다.](../images/promotion-6-seller-first-query.png)

![구매자는 행사 ID로 같은 행을 조회하며 FOR NO KEY UPDATE에서 기다렸다.](../images/promotion-6-buyer-wait-query.png)

![구매자 쿠폰함에 신규 발급을 받지 않는 행사라는 안내가 표시됐다.](../images/promotion-6-issue-rejected.png)

</details>

## 결론

`@Transactional`만으로는 **발급 여부를 판단한 순간부터 커밋할 때까지** 행사 상태를 유지할 수 없었다.

판매자만 잠그면 구매자의 일반 조회를 막을 수 없고, 구매자만 잠그면 중단 시각이 처리 순서와 어긋날 수 있다. 그래서 양쪽 모두 행사를 먼저 잠근 뒤 발급 여부를 판단하거나 중단 시각을 정하도록 했다. 다만 같은 행사에서 여러 구매자가 동시에 쿠폰을 신청하면 구매자끼리도 잠금을 기다릴 수 있다.
