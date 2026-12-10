# 배포 필수 파일 목록

> git에 없지만 운영에 있는 것. 비밀값·실명은 적지 않는다.

## 1. 배포 방법

- 명령: `railway up --detach -p 4865b058-3e9c-405a-8021-f17f78d9091e -e production -s class_stock` (Dockerfile 빌드)
- 브랜치: `main`
- 서비스가 GitHub(namijini0403/class_stock)에 연결돼 있지만 2026-12-10 확인으로는 push 로 자동 배포되지 않았다.

## 2. git 밖에서 따로 챙기는 파일

| 파일(경로) | 무엇인가 | 어디에 보관돼 있나 | 없으면 어떻게 되나 |
|---|---|---|---|
| `data/kr-public-prices.json` | 국내 시세 캐시(공공데이터에서 받은 마지막 정상 시세, `.gitignore` 대상) | 운영 컨테이너 /app/data — 볼륨이 아님(이미지 안). 지난 배포 때 로컬 폴더에서 함께 올라감 | 새 배포 뒤 시세가 비고, 공공데이터 갱신이 실패하면(2026-12 초부터 실패 기록) 매매 가격이 없음 |

- 주의: /app/data 는 볼륨이 아니라서 재배포하면 컨테이너 안에서 바뀐 내용이 사라진다. 배포 전에 컨테이너의 data/kr-public-prices.json 을 받아 같은 경로에 두고, 시세 갱신이 정상인지 먼저 확인한다.

## 3. 환경변수 (이름만)

JWT_SECRET(32자 이상), ADMIN_PASSWORD(8자 이상), PUBLIC_DATA_SERVICE_KEY, DATABASE_URL 등 — 비면 기동 거부(server.js)

## 4. 업로드에서 빼는 파일

- `.railwayignore`/`.gitignore`: .env*, node_modules, ADMIN_PASSWORD.txt, PUBLIC_DATA_KEY.txt, runtime/

## 5. 배포 뒤 확인

- 점검할 주소: `docs/exposure-review.md` 와 같음
- 되돌리는 법: Railway 이전 배포를 redeploy
- 담당: 미정
- 다음 점검일: 2027-01-29
