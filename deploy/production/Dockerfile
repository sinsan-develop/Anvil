# 운영 앱 이미지. 서버에서 tag를 받아 빌드한 결과만 담는다. 비밀값과 자료는 담지 않고 실행할 때 연결한다.
FROM node:24.22.1-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY apps/server apps/server
COPY apps/web/dist apps/web/dist
COPY apps/connector apps/connector
COPY contracts contracts
COPY deploy/production deploy/production
COPY scripts/setup-wsl-development.ts scripts/
# 서버의 파일 권한 설정이 달라도 앱 계정이 읽을 수 있게 한다.
RUN chmod -R a+rX apps contracts deploy scripts package.json
CMD ["sh", "-c", "umask 077; exec node deploy/production/start.ts"]
