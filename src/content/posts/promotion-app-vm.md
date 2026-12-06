---
title: "가상 프로모션 서비스 구현기 - 4"
summary: "건물공사"
series: promotion
tags: ["Linux", "VMware"]
draft: false
date: 2026-12-02
order: 4
---

쿠폰 기능을 추가하기 전에 인텔리제이를 켜 두지 않아도 브라우저에서 [3편에서 만든 주문 앱](promotion-order-flow.md)을 열 수 있도록 했다. PostgreSQL은 기존 DB VM에 두고, Windows에서 빌드한 JAR를 새 Ubuntu VM에 올렸다.

| 구분 | vCPU | 메모리 | 가상 디스크 | 실행한 서비스 |
|---|---|---|---|---|
| 새로 만든 앱 VM | 2개 | 6 GiB | 20 GiB | Java 17, Spring Boot 내장 Tomcat |
| 기존 DB VM | 2개 | 6 GiB | 20 GiB | PostgreSQL 16, `promotion` DB |

![VM 구성도. 안쪽에는 앱 VM과 DB VM이 있고, 오른쪽 아래에는 Windows 호스트(192.168.147.1)가 있다. 두 VM은 VMnet8(NAT)으로 인터넷에 연결된다. Windows는 VMnet1(Host-only)을 통해 앱 192.168.147.20:8080에 접속하고, 앱은 DB 192.168.147.21:5432로 주문을 조회한다.](../images/promotion-4-deployed-topology.svg)

첫 배포는 수동으로 했다. Windows의 인텔리제이에서 Gradle로 JAR를 빌드했다. 로컬 터미널을 열어 `scp`로 JAR를 앱 VM에 복사한 뒤 `systemd`에 등록한 서비스로 실행했다. 배포가 끝나면 구매자는 Windows 브라우저에서 `192.168.147.20:8080`을 열고, 앱은 주문을 조회할 때 DB VM의 `192.168.147.21:5432`로 접속한다.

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

네트워크 설정을 적용하자 `.150`으로 열어 둔 터미널 세션이 끊겼다.

![DB VM의 Netplan(VMnet1) 설정에는 192.168.147.21/24가 저장돼 있지만, PostgreSQL의 listen_addresses에는 localhost와 이전 주소 192.168.147.150이 남아 있다.](../images/promotion-4-db-listen-address.png)

Netplan에는 DB VM의 새 주소 `.21`이 저장돼 있었다. PostgreSQL이 접속 요청을 받을 주소는 `listen_addresses`에서 따로 정한다. 여기에 남아 있던 `.150`을 `.21`로 바꿨다.

## 앱 VM에서 JAR를 실행하기

Windows에서 `scp`로 보낸 JAR는 앱 VM의 홈 디렉터리에 `~/promotion.jar`로 도착했다. 앱 VM에서 다음 명령으로 파일을 `/opt/promotion/promotion.jar`에 복사했다. 이 경로를 나중에 서비스가 실행할 JAR의 위치로 사용했다.

```bash
sudo install -D -m 644 ~/promotion.jar /opt/promotion/promotion.jar
```

### JRE와 JDK의 차이점

처음에는 인텔리제이에서 쓰던 JDK를 서버에도 설치해야 하는 줄 알았다. JRE는 자바 프로그램을 실행하는 환경이고, JDK는 실행 환경에 더해 소스 코드를 컴파일하는 `javac` 같은 개발 도구도 제공한다. Windows에서 이미 JAR를 빌드했으니 앱 VM에서는 `java -jar`로 실행할 수 있는 Java 17 JRE면 충분했다. 웹 요청을 받을 Tomcat도 이 JAR에 들어 있다.

<details>
<summary>Ubuntu에서 java를 찾았더니 JRE가 나왔던 화면</summary>

![앱 VM에서 java -version을 입력하자 Ubuntu가 openjdk-17-jre-headless를 포함한 설치 후보를 보여 준다.](../images/promotion-4-java-runtime.png)

Ubuntu가 보여 준 것은 방금 입력한 `java` 명령을 제공하는 패키지였다. 이 서버는 화면을 띄우는 데스크톱 기능도 필요 없어서 `openjdk-17-jre-headless`를 썼다.

</details>

### `java -jar` 직접 실행과 `systemd` 서비스 실행

앱 VM에서 JAR를 직접 실행하는 방법은 간단하다. SSH로 접속한 터미널에서 DB 접속에 쓸 환경변수를 `export`한 뒤 다음 명령을 입력하면 된다.

```bash
java -jar /opt/promotion/promotion.jar
```

이렇게 띄우면 Java 프로세스가 그 터미널에서 실행된다. `Ctrl+C`를 누르면 앱이 멈추고, SSH 연결을 끊을 때도 함께 종료될 수 있다. 배포를 마치고 내가 로그아웃한 뒤에도 구매자는 주문할 수 있어야 했다. 그래서 같은 `java -jar` 명령을 앱 VM의 서비스 관리자 `systemd`가 실행하고 관리하도록 했다.

### `promotion`이라는 서비스 이름 등록하기

앱 VM에서 `sudo nano /etc/systemd/system/promotion.service`로 서비스 파일을 열었다.

![앱 VM의 deploy 계정에서 nano로 /etc/systemd/system/promotion.service를 여는 명령.](../images/promotion-4-service-open.png)

**서비스 이름을 정하는 곳은 바로 이 경로의 파일명이다.** `promotion`은 내가 고른 이름이고, `.service`는 systemd가 서비스로 다루는 파일에 붙는 확장자다. 이 이름으로 저장하면 서비스의 전체 이름은 `promotion.service`가 된다.

![promotion.service의 전체 설정. User는 deploy, WorkingDirectory는 /opt/promotion이다. EnvironmentFile은 promotion.env를 가리키고 ExecStart는 Java로 promotion.jar를 실행한다.](../images/promotion-4-service-unit.png)

`[Service]`의 `ExecStart`에는 `/usr/bin/java -jar /opt/promotion/promotion.jar`를 적었다. 그 위의 `EnvironmentFile`은 이 명령에 전달할 DB 접속 정보를 `/etc/promotion/promotion.env`에서 읽도록 한다.

첫 배포에서 `DB_URL`은 기존 DB VM인 `.21`을 가리켰다. 이후 DB VM을 새로 만들면서 주소를 `.22`로 바꿨다. 아래는 그때 앱 VM에 저장한 환경변수 파일이다.

![앱 VM의 promotion.env에 적힌 DB_URL은 jdbc:postgresql://192.168.147.22:5432/promotion이고, DB_USERNAME은 promotion_owner다.](../images/promotion-4-env-db-endpoint.png)

### 새 서비스 설정을 읽고 처음 실행하기

두 파일을 준비한 뒤 앱 VM에서 다음 두 명령을 차례로 실행했다.

```bash
sudo systemctl daemon-reload
sudo systemctl start promotion
```

첫 줄은 `systemd`에 새 서비스 파일을 읽게 한다. 둘째 줄의 `start promotion`은 `start promotion.service`의 줄임 표기다. 서비스를 시작하면 `systemd`가 환경변수 파일을 읽고 그 값을 Java 프로세스에 전달한다. Spring Boot는 시작할 때 `DB_URL`이 있으면 그 주소를 쓰고, 없으면 `application.yml`의 기본값인 `.150`을 쓴다. **DB 주소를 바꿀 때는 환경변수 파일을 수정하고 서비스를 재시작하면 같은 JAR로 새 DB에 연결할 수 있다.**

## 첫 실행에서 거절된 DB 접속

첫 배포 때는 기존 DB VM(`.21`)에 연결하는 과정에서 앱이 종료돼 주문 화면이 열리지 않았다. 아래 두 화면은 DB 주소를 `.22`로 바꾼 뒤 같은 오류를 다시 확인했을 때 찍었다.

앱 VM에서 `systemctl status promotion`을 열어 보니 Java 프로세스가 `status=1/FAILURE`로 종료됐고, 서비스는 `activating (auto-restart)` 상태로 다음 실행을 기다리고 있었다.

![앱 VM의 promotion.service 상태. Java 프로세스가 status=1/FAILURE로 종료됐고 서비스는 activating (auto-restart) 상태다.](../images/promotion-4-app-retry-status.png)

종료 원인은 앱 VM의 서비스 로그(`sudo journalctl -u promotion.service`)에서 확인했다. 내장 Tomcat이 8080번 포트를 초기화한 뒤, DB 연결을 시도하는 대목에 PostgreSQL의 응답이 찍혔다.

![앱 로그에서 Tomcat과 HikariPool이 시작된 뒤 PostgreSQL이 앱 VM 192.168.147.20의 promotion_owner 계정으로 promotion DB에 접속할 때 일치하는 pg_hba.conf 규칙이 없다고 응답한다.](../images/promotion-4-app-hba-error.png)

`no pg_hba.conf entry for host "192.168.147.20"`에서 `.20`은 요청을 보낸 앱 VM의 주소다. PostgreSQL이 이 오류를 돌려줬으니 요청은 DB까지 도달한 상태였다.

DB VM의 `pg_hba.conf`는 들어온 연결에 적용할 인증 규칙을 정한다. `.20`에서 `promotion_owner` 계정으로 `promotion` DB에 접속하는 경우에 맞는 규칙이 없어 이 파일을 열었다.

![DB VM의 dbops 계정에서 /etc/postgresql/16/main/pg_hba.conf를 nano로 여는 명령.](../images/promotion-4-hba-open.png)

아래는 새 DB VM에도 적용한 규칙이다. 마지막 줄의 `192.168.147.20/32`는 앱 VM 한 대를 가리킨다. 그 주소에서 `promotion_owner` 계정으로 `promotion` DB에 접속할 때 암호화된 연결(`hostssl`)을 사용하고, `scram-sha-256` 방식으로 비밀번호를 인증하도록 했다. [PostgreSQL 16 접속 인증 문서](https://www.postgresql.org/docs/16/auth-pg-hba-conf.html)

![pg_hba.conf의 마지막 줄. hostssl 규칙에 데이터베이스 promotion, 계정 promotion_owner, 앱 VM 주소 192.168.147.20/32와 인증 방식 scram-sha-256이 표시돼 있다.](../images/promotion-4-hba-rule.png)

앱 VM에서 `systemctl status promotion --no-pager`로 서비스 상태를 확인했다. 아래는 오류를 재현하기 전에 찍은 정상 상태 화면이다. 이때도 앱의 DB 주소는 `.22`였다. `Loaded` 줄의 `enabled`는 앱 VM이 부팅될 때 서비스를 시작하도록 설정했다는 뜻이고, `Active` 줄의 `active (running)`은 지금 Java 프로세스가 실행 중이라는 뜻이다.

![앱 VM에서 확인한 promotion.service 상태. Loaded 줄에 enabled, Active 줄에 active (running)이 표시되고 Java가 /opt/promotion/promotion.jar를 실행 중이다.](../images/promotion-4-service-running.png)

Windows 브라우저에서 `http://192.168.147.20:8080`을 열고 `buyer01`로 로그인하자 구매자 화면이 떴다.

5편에서는 검정 티셔츠 두 장을 주문할 때 3천 원 쿠폰을 적용하면 결제 금액이 어떻게 달라지는지 살펴본다.
