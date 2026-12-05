---
title: "가상 프로모션 서비스 구현기 - 4"
summary: "건물공사"
series: promotion
tags: ["Linux", "VMware"]
draft: false
date: 2026-12-02
order: 4
---

[3편](promotion-order-flow.md)까지는 Windows에서 IntelliJ로 프로모션 앱을 실행했다. 쿠폰 기능을 붙이기 전에 앱을 새 VM으로 옮겨 보기로 했다. 새 VM에서도 기존 PostgreSQL에 저장된 주문을 읽을 수 있을까? 그 주문을 취소한 뒤 앱만 다시 시작해도 구매자의 **My orders**와 판매자의 **Cancellation records**에 기록이 남을까?

VMware에 Ubuntu VM을 한 대 더 만들어 앱을 옮기고, PostgreSQL은 기존 DB VM에서 계속 실행했다.

| 구분 | vCPU | 메모리 | 가상 디스크 | 실행한 서비스 |
|---|---|---|---|---|
| 새로 만든 앱 VM | 2개 | 6 GiB | 20 GiB | Java 17, Spring Boot 내장 Tomcat |
| 기존 DB VM | 2개 | 6 GiB | 20 GiB | PostgreSQL 16, `promotion` DB |

![VM 구성도. 안쪽에는 앱 VM과 DB VM이 있고, 오른쪽 아래에는 Windows 호스트(192.168.147.1)가 있다. 두 VM은 VMnet8(NAT)으로 인터넷에 연결된다. Windows는 VMnet1(Host-only)을 통해 앱 192.168.147.20:8080에 접속하고, 앱은 DB 192.168.147.21:5432로 주문을 조회한다.](../images/promotion-4-deployed-topology.svg)

첫 배포는 수동으로 했다. Windows에서 Gradle로 JAR를 빌드하고 로컬 터미널을 키고 `scp` 명령어로 앱 VM에 복사한 뒤, `systemd`에 등록한 서비스로 실행했다. 배포가 끝나면 구매자는 Windows 브라우저에서 `192.168.147.20:8080`을 열고, 앱은 주문을 조회할 때 DB VM의 `192.168.147.21:5432`로 접속한다.

## 기존 DB 주소를 `.150`에서 `.21`로 바꾼 이유

두 VM은 `VMnet8(NAT)`만으로도 서로 통신할 수 있다. 이번에는 각 VM에 가상 랜카드를 두 개씩 붙였다. Ubuntu 패키지를 내려받는 VMnet8 쪽 주소는 DHCP로 자동 할당받고, Windows에서 앱을 열거나 앱에서 DB를 찾을 때 쓰는 주소는 `VMnet1(Host-only)`에 고정했다. 이렇게 하면 VMnet8에서 새 IP를 받더라도 브라우저에 입력하는 앱 주소(`192.168.147.20`)와 `DB_URL`에 적어 둔 DB 주소(`192.168.147.21`)는 그대로 쓸 수 있다.

Ubuntu 설치 화면에서 앱 VM 한 대에 IP가 두 개 보인 것도 이 때문이다. `ens32`와 `ens33`은 Ubuntu가 두 랜카드에 붙인 이름이다. 설치할 때는 두 카드 모두 DHCP를 사용했다. DHCP 서버는 주소를 요청한 장치에 정해진 범위 안의 IP를 일정 시간 빌려준다. `ens32`는 VMnet8에서 `192.168.235.137`을, `ens33`은 VMnet1에서 `192.168.147.128`을 받았다. 이때 `ens33`이 받은 `.128`을 앱의 고정 주소인 `.20`으로 바꿨다.

<details>
<summary>Ubuntu 설치 화면에서 두 랜카드가 받은 주소 보기</summary>

![앱 VM의 Ubuntu 설치 화면. ens32에는 DHCPv4 192.168.235.137/24, ens33에는 DHCPv4 192.168.147.128/24가 표시돼 있다.](../images/promotion-4-app-network-setup.png)

</details>

앱 주소를 정하고 기존 DB VM의 고정 주소인 `192.168.147.150`을 그대로 쓰려고 하니 GPT가 주소가 겹칠 수도 있다고 답변해줘서 직접 내 PC의 VMware 네트워크 편집기에서 **VMnet1**을 선택하고 **DHCP Settings**를 열어 봤다.

![VMware의 VMnet1 DHCP 설정 창. Starting IP address는 192.168.147.128이고 Ending IP address는 192.168.147.254다.](../images/promotion-4-vmnet1-dhcp-range.jpg)

시작 주소는 `192.168.147.128`, 끝 주소는 `192.168.147.254`였다. DB에 고정한 `.150`도 그 사이에 있었다. Ubuntu에서 주소를 직접 지정해도 VMware의 DHCP 할당 범위에서 그 주소가 빠지지는 않는다. 예를 들어 DB VM을 꺼 둔 동안 새 VM이 `.150`을 할당받으면, 나중에 DB VM을 켰을 때 두 VM의 주소가 겹칠 수 있다. 그 가능성을 피하려고 DB 주소를 할당 범위 밖인 `192.168.147.21`로 옮겼다.

네트워크 설정을 적용하자 `.150`으로 열어 둔 터미널 세션이 끊겼다. 그와 동시에 PostgreSQL의 설정 파일을 바꿔야 되지 않나? 생각이 들었고 DB VM에서 확인한 두 줄에는 서로 다른 주소가 찍혀 있었다.

![DB VM의 Netplan 설정에는 192.168.147.21/24가 저장돼 있지만, PostgreSQL의 listen_addresses에는 localhost와 이전 주소 192.168.147.150이 남아 있다.](../images/promotion-4-db-listen-address.png)

위쪽은 Netplan에 저장한 DB VM의 주소이고, 아래쪽의 `listen_addresses`는 PostgreSQL이 접속을 받을 주소다. VM 설정에는 이미 `.21`이 있었지만 PostgreSQL에는 `.150`이 남아 있었다. PostgreSQL이 `.21`에서 접속을 받도록 바꾸고 나니 앱에도 새 주소를 알려 줘야 했다.

## 앱 VM에서 JAR를 어떻게 실행할까?

Windows에서 `scp`로 보낸 JAR는 앱 VM의 홈 디렉터리에 `~/promotion.jar`로 도착했다. 앱 VM에서 다음 명령으로 파일을 `/opt/promotion/promotion.jar`에 복사했다. 이 경로를 나중에 서비스가 실행할 JAR의 위치로 사용했다.

```bash
sudo install -D -m 644 ~/promotion.jar /opt/promotion/promotion.jar
```

### 앱 VM에는 왜 JRE만 설치했을까?

처음에는 IntelliJ에서 쓰던 JDK를 서버에도 설치해야 하는 줄 알았다. JRE는 자바 프로그램을 실행하는 환경이고, JDK는 실행 환경에 더해 소스 코드를 컴파일하는 `javac` 같은 개발 도구도 제공한다. Windows에서 이미 JAR를 빌드했으니 앱 VM에서는 `java -jar`로 실행할 수 있는 Java 17 JRE면 충분했다. 웹 요청을 받을 Tomcat도 이 JAR에 들어 있다.

<details>
<summary>Ubuntu에서 java를 찾았더니 JRE가 나왔던 화면</summary>

![앱 VM에서 java -version을 입력하자 Ubuntu가 openjdk-17-jre-headless를 포함한 설치 후보를 보여 준다.](../images/promotion-4-java-runtime.png)

Ubuntu가 보여 준 것은 방금 입력한 `java` 명령을 제공하는 패키지였다. 이 서버는 화면을 띄우는 데스크톱 기능도 필요 없어서 `openjdk-17-jre-headless`를 썼다.

</details>

### 어차피 `java -jar`로 실행하는데 왜 서비스로 등록했을까?

앱 VM에서 JAR를 직접 실행하는 방법은 간단하다. SSH로 접속한 터미널에서 DB 접속에 쓸 환경변수를 `export`한 뒤 다음 명령을 입력하면 된다.

```bash
java -jar /opt/promotion/promotion.jar
```

이렇게 띄우면 Java 프로세스가 그 터미널에서 실행된다. `Ctrl+C`를 누르면 앱이 멈추고, SSH 연결을 끊을 때도 함께 종료될 수 있다. 배포를 마치고 내가 로그아웃한 뒤에도 구매자는 주문할 수 있어야 했다. 그래서 같은 `java -jar` 명령을 앱 VM의 서비스 관리자 `systemd`가 실행하고 관리하도록 했다.

### `promotion`이라는 서비스 이름 등록하기

앱 VM의 터미널에서 다음 명령으로 새 서비스 파일을 열었다.

```bash
sudo nano /etc/systemd/system/promotion.service
```

**서비스 이름을 정하는 곳은 바로 이 경로의 파일명이다.** `promotion`은 내가 고른 이름이고, `.service`는 systemd가 서비스로 다루는 파일에 붙는 확장자다. 이 이름으로 저장하면 서비스의 전체 이름은 `promotion.service`가 된다.

서비스 파일의 `[Service]` 설정 가운데 JAR 실행과 DB 접속에 쓰이는 두 줄을 옮기면 다음과 같다.

```ini
[Service]
ExecStart=/usr/bin/java -jar /opt/promotion/promotion.jar
EnvironmentFile=/etc/promotion/promotion.env
```

`ExecStart`는 앱을 어떤 명령으로 띄울지 정한다. `EnvironmentFile`은 그때 사용할 DB 접속 정보를 어디서 읽을지 정한다. 이 경로에 있는 `/etc/promotion/promotion.env`에는 DB 계정과 비밀번호를 설정했고, 주소는 앞에서 바꾼 `.21`로 적었다.

```ini
DB_URL=jdbc:postgresql://192.168.147.21:5432/promotion
```

### 새 서비스 설정을 읽고 처음 실행하기

두 파일을 준비한 뒤 앱 VM에서 다음 두 명령을 차례로 실행했다.

```bash
sudo systemctl daemon-reload
sudo systemctl start promotion
```

첫 줄은 `systemd`에 새 서비스 파일을 읽게 한다. 둘째 줄의 `start promotion`은 `start promotion.service`의 줄임 표기다. 앞에서 그 이름으로 저장한 서비스를 시작하면 `systemd`가 환경변수 파일을 읽고 그 값을 Java 프로세스에 전달한다. Spring Boot는 시작할 때 `DB_URL`이 있으면 그 주소를 쓰고, 없으면 `application.yml`의 기본값인 `.150`을 쓴다. **같은 JAR라도 이번 실행에서는 `.21`을 읽기 때문에 다시 빌드할 필요가 없었다.**

## JAR를 올렸는데 왜 웹 화면은 열리지 않았을까?

그런데 브라우저에서 주문 화면이 열리지 않았다. 앱 VM에서 `systemctl status promotion`으로 상태를 확인하니 예상과 다른 두 줄이 찍혀 있었다.

![첫 기동의 systemctl status 출력. 서비스는 disabled이고, Java 프로세스는 status=1/FAILURE로 종료되어 activating (auto-restart) 상태다.](../images/promotion-4-systemd-status.png)

`status=1/FAILURE`는 Java 프로세스가 오류로 종료됐다는 뜻이다. 첫 기동 당시 서비스에는 앞에서 발췌한 두 줄 외에도 실패한 앱을 다시 시작하는 설정이 있었다. 그래서 상태에 `activating (auto-restart)`가 찍혔다. 위쪽의 `disabled`는 또 다른 설정이다. `start`는 지금 서비스를 켜고, `enable`은 VM이 부팅될 때도 서비스가 시작되도록 등록한다. 캡처를 찍은 때에는 부팅 시 자동 시작이 꺼져 있었다. 당장 웹 화면이 열리지 않은 이유는 Java가 종료되기 직전의 로그에서 찾았다. [systemctl 공식 문서](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html)

![앱 로그에서 내장 Tomcat이 시작된 뒤 DB 연결을 시도한다. PostgreSQL이 앱 VM 주소 192.168.147.20에 일치하는 pg_hba.conf 규칙이 없다고 응답한다.](../images/promotion-4-postgres-auth-log.png)

내장 Tomcat을 시작했다는 줄 아래에 PostgreSQL의 응답이 있었다. `no pg_hba.conf entry for host "192.168.147.20"`. 앱 설정에는 DB 주소로 **21**을 넣었는데 왜 오류에는 **20**이 찍혔을까?

이 문장을 쓴 쪽은 DB였다. 앱은 21번을 찾아갔고, DB에서 보면 접속을 요청한 컴퓨터는 20번이다. 여기까지 응답이 돌아왔으니 확인할 곳도 좁혀졌다. DB VM의 `pg_hba.conf`에서 **20번 앱 VM이 `promotion_owner` 계정으로 `promotion`에 접속할 때** 적용할 인증 규칙이 필요했다.

```text
hostssl  promotion  promotion_owner  192.168.147.20/32  scram-sha-256
```

`/32`는 앱 VM의 주소 하나를 가리킨다. 이 줄은 그 주소에서 들어온 암호화된 연결에 비밀번호 인증 방식을 지정한다. 규칙을 반영한 뒤 Windows 브라우저에서 앱 VM의 8080번 포트로 접속해 `buyer01`로 로그인했다. [PostgreSQL 16 접속 인증 문서](https://www.postgresql.org/docs/16/auth-pg-hba-conf.html)

## 주문 번호는 같은데 상태가 달랐다

**My orders**에는 **Order #1**, 검정 티셔츠 M과 L 각 한 장, 합계 4만 원이 있었다. 번호도 상품도 3편과 같았다. 그런데 상태는 `Accepted`였고, 주문 1번 카드에는 **Cancel order** 버튼이 남아 있었다.

![새 VM에 배포한 뒤 buyer01의 My orders에서 본 주문 1번. 검정 티셔츠 M과 L 각 한 장의 합계는 40,000원이고 상태는 Accepted다.](../images/promotion-4-vm-buyer-my-orders.png)

`seller01`의 **Store orders**에서 주문 시각을 확인했다. **11월 29일 10시 28분**, 앱을 새 VM에 올린 12월 1일보다 앞선 주문이다. 같은 판매자의 **Cancellation records**는 비어 있었다.

![같은 시점의 seller01 화면. Cancellation records 첫 페이지에는 취소 기록이 한 건도 없다.](../images/promotion-4-vm-seller-cancellations.png)

3편에서 촬영한 주문은 별도 테스트 환경에서 만들었다. 지금 연결한 PostgreSQL에도 1번 주문이 있었지만, 이쪽에서는 구매자가 아직 취소하지 않았다. 배포 전에 넣은 주문을 새 앱에서 읽을 수 있다는 건 확인했다. 취소 이력까지 보존되는지 보려면 **바로 이 주문을 취소하고, 앱을 다시 시작한 뒤 같은 기록을 찾아야 했다.**

## 앱을 다시 켠 뒤에도 남은 한 줄

`buyer01`로 돌아가 주문 1번 카드에서 **Cancel order**를 눌렀다. 두 장이 함께 취소됐고 **My orders**에는 한 건을 취소했다는 안내가 떴다. 주문 카드에는 `Cancelled`와 함께 `Original total ₩40,000`이 표시됐다.

![재시작 전 구매자 화면. Orders cancelled: 1 안내 아래에 주문 1번, 취소 상태, 원래 금액 40,000원과 두 상품이 남아 있다.](../images/promotion-4-before-restart-buyer.png)

판매자의 빈 취소 목록에도 한 줄이 생겼다. `order_id`는 구매자가 본 주문 번호이고, `id`는 이 취소 기록에 붙은 번호다. 이번에는 둘 다 1이었다. 앱을 다시 켠 뒤 대조할 수 있도록 사유 **구매자 요청**과 화면에 찍힌 취소 시각 **2026-12-01 18:44:37.896054**도 함께 확인했다.

![재시작 전 판매자의 Cancellation records. 취소 기록 1번이 주문 1번을 가리키고 사유와 취소 시각이 표시된다.](../images/promotion-4-before-restart-seller.png)

두 계정에서 로그아웃한 뒤 DB VM은 켜 둔 채 앱 VM에서 `sudo systemctl restart promotion`을 실행했다. `systemctl show`로 확인한 새 프로세스의 시작 시각과 상태는 다음과 같았다.

```text
ExecMainStartTimestamp=Tue 2026-12-01 18:45:40 UTC
ActiveState=active
```

`buyer01`로 다시 로그인해 **My orders**를 열었다. 방금 한 건을 취소했다는 안내는 사라졌다. 그 아래에 있던 **주문 1번**은 여전히 `Cancelled`였다. 원래 금액 4만 원도, M과 L을 한 장씩 샀다는 두 줄도 남아 있었다.

![재시작 후 구매자 화면. 일회성 취소 안내가 사라진 자리 아래에 주문 1번과 Cancelled, 원래 금액 40,000원이 보인다.](../images/promotion-4-after-restart-buyer.png)

마지막으로 `seller01`로 로그인해 **Cancellation records**를 열었다. 주문 1번에 연결된 취소 기록은 여전히 한 건이었다. 기록 번호 1, 사유, 소수점 아래 여섯 자리까지 취소 시각도 같았다.

![재시작 후 판매자 화면. 주문 1번의 취소 기록은 한 건이며 기록 ID 1, 구매자 요청, 2026-12-01 18:44:37.896054가 재시작 전과 같다.](../images/promotion-4-after-restart-seller.png)

이번에 새 VM에서 찾아낸 것은 11월 29일에 접수된 주문이었다. 그 주문에 배포 후 남긴 취소 이력은 Java 프로세스를 다시 띄운 뒤에도 조회됐다. 구매자의 주문 카드와 판매자의 취소 기록을 함께 보니, 앱을 옮긴 시점과 주문에 실제로 변화가 생긴 시점을 구별할 수 있었다.

## 3천 원을 할인하면 판매자는 얼마를 부담할까?

이번 주문에서 판매자가 본 4만 원은 이미 들어온 주문의 금액이다. 같은 티셔츠 두 장에 3천 원 할인 행사를 열려고 한다면, 행사를 공개하기 전에 계산해 보고 싶은 금액이 있다. 구매자가 낼 금액은 3만 7천 원인데, 할인한 3천 원 가운데 내 가게가 부담할 금액은 얼마일까?

5편에서는 `seller01`로 행사를 만들고, 공개하기 전에 검정 티셔츠 M과 L 한 장씩을 미리 계산해 본다. 판매자가 **구매자의 결제 예정액과 자신의 할인 부담액**을 확인한 뒤 행사를 공개할 수 있도록 하는 것이 다음 기능이다.
