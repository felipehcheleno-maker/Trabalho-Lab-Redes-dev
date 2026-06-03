# GameOps Arena - Prática 01 de Gerência de Redes

Sistema de gerenciamento de jogos desenvolvido para a Prática 01, com aplicação Node.js, CRUD, login, observabilidade e simulação de incidentes.

## O que foi diferenciado no projeto

- Endpoints de usuários trocados para **/players**.
- Login/cadastro em **/auth/login** e **/auth/signup**.
- CRUD principal em **/library/games**.
- Campos próprios de jogos: gênero, plataforma, estúdio, ano, status, progresso, horas jogadas e favorito.
- Recurso extra: marcar/desmarcar jogo como favorito.
- Logs estruturados com eventos como **GAME_CREATED**, **LOGIN_FAILED**, **MATCHMAKING_ERROR**, **CPU_BOSS_FIGHT** e **LAG_SPIKE**.
- Interface reorganizada com visual gamer/neon e menu lateral.
- Código reorganizado: servidor em `app/src/server.js`, front-end em `app/public/assets`.
- Dashboards do Grafana com tema GameOps Arena.

## Como executar

```bash
docker compose up --build
```

Acesse:

- Aplicação: http://localhost:3003
- Grafana: http://localhost:3001
- Prometheus: http://localhost:9090
- Métricas da aplicação: http://localhost:3003/metrics

## Incidentes simulados

- `GET /incidents/error-burst`: alta taxa de erro, gerando **MATCHMAKING_ERROR** e HTTP 500.
- `GET /incidents/cpu-boss`: sobrecarga de CPU, simulando cálculo pesado de ranking.
- `GET /incidents/lag-spike`: instabilidade/delay, simulando lentidão externa.

## Entregáveis da prática

- `docker-compose.yml` com Prometheus, Node Exporter, Loki, Promtail, Grafana e aplicação Node.js.
- Logs estruturados gravados em `app/logs/arena-events.log`.
- Métricas Prometheus em `/metrics`.
- Dashboards JSON em `monitoring/grafana/dashboard_files`.
