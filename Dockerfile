FROM node:22-alpine AS build
WORKDIR /app
COPY src/sim.js ./sim.js
COPY src/frontend/package.json src/frontend/package-lock.json* ./frontend/
WORKDIR /app/frontend
RUN npm install --no-audit --no-fund
COPY src/frontend/ ./
RUN npm run build

FROM nginx:1.27-alpine
COPY --from=build /app/frontend/dist/ /usr/share/nginx/html/
COPY data/map.json data/plans.json data/plan_ga.json* data/policy.json* data/results.json* /usr/share/nginx/html/data/
COPY src/nginx.conf /etc/nginx/conf.d/default.conf
