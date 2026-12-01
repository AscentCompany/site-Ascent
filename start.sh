#!/bin/bash
set -e

# =============================================================
# start.sh — Inicializa o sistema Ascent:
#   1. Detecta/instala docker compose
#   2. Atualiza repositório via git pull
#   3. Configura ambiente (.env)
#   4. Prepara volume persistente (/dados/mysql)
#   5. Derruba containers anteriores sem apagar volumes/dados
#   6. Atualiza imagens Docker via pull
#   7. Sobe a stack (MySQL + API) via docker compose
#   8. Aguarda o MySQL ficar pronto
#   9. Aplica schema e dados base se necessário (idempotente)
#  10. Gera o script start-logs.sh (ascent-logs NÃO sobe aqui)
#  11. Configura DuckDNS e crontabs (@reboot + ascent-logs */3)
#
# Logs (ascent-logs): inicializado via cron a cada 3 minutos (./start-logs.sh)
# Importação ANAC (Apache POI): inicialização manual via ./apache-po.sh
# =============================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

ENV_FILE="$SCRIPT_DIR/.env"
COMPOSE_FILE="$SCRIPT_DIR/docker-compose.yml"
PROJECT_NAME="ascent"
export COMPOSE_PROJECT_NAME="$PROJECT_NAME"

LOCK_FILE="$SCRIPT_DIR/.start.lock"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo ">> Outra execução do start.sh já está em andamento. Nada a fazer."
  exit 0
fi

echo "=== 1. Detectando docker compose ==="
if docker compose version &>/dev/null; then
  COMPOSE=(docker compose)
elif command -v docker-compose &>/dev/null; then
  COMPOSE=(docker-compose)
else
  echo ">> docker compose não encontrado. Instalando plugin..."
  DOCKER_CONFIG=${DOCKER_CONFIG:-$HOME/.docker}
  mkdir -p "$DOCKER_CONFIG/cli-plugins"
  curl -SL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-$(uname -m)" \
    -o "$DOCKER_CONFIG/cli-plugins/docker-compose"
  chmod +x "$DOCKER_CONFIG/cli-plugins/docker-compose"
  if docker compose version &>/dev/null; then
    COMPOSE=(docker compose)
    echo ">> Plugin instalado com sucesso!"
  else
    echo "ERRO: Não foi possível instalar docker compose. Abortando."
    exit 1
  fi
fi

compose() {
  "${COMPOSE[@]}" --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

echo "=== 2. Atualizando repositório ==="
git pull origin develop 2>/dev/null || git pull 2>/dev/null || true

echo "=== 3. Configurando ambiente (.env) ==="
if [ ! -f "$ENV_FILE" ]; then
cat << 'EOF' > "$ENV_FILE"
# =============================================================
# Banco de Dados MySQL (Container mysql)
# Dentro da rede Docker o host correto é "mysql".
# =============================================================
DB_HOST=mysql
DB_PORT=3306
DB_DATABASE=ascent
DB_USER=admin
DB_PASSWORD=admin
DB_ROOT_PASSWORD=root
MYSQL_ROOT_PASSWORD=root

# =============================================================
# ascent-api (Node.js)
# =============================================================
APP_HOST=0.0.0.0
APP_PORT=80
AMBIENTE_PROCESSO=producao
NOTIFICADOR_URL=http://ascent-logs:8080

# =============================================================
# ascent-logs (Java — Notificações Slack/Email)
# =============================================================
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/EXEMPLO/GERAL
SLACK_WEBHOOK_CADASTRO_URL=https://hooks.slack.com/services/EXEMPLO/CADASTRO
EMAIL_REMETENTE=exemplo@gmail.com
SENHA_APP=exemplo_senha

# =============================================================
# ascent-apachepoi (Java — Leitura S3 ANAC) — usado manualmente por apache-po.sh
# =============================================================
AWS_REGION=us-east-1
AWS_BUCKET=ascent-base-de-dados
AWS_PREFIXO_ARQUIVOS=anac_part_
AWS_TOTAL_PARTES=23
AWS_ARQUIVO_ANAC=anac_part_001.xlsx
AUTO_IMPORT=true

# Na EC2 com LabRole deixe as chaves vazias.
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
AWS_SESSION_TOKEN=
EOF
  echo ".env criado com sucesso!"
else
  echo ".env já existe. Usando configurações existentes."
fi

# Garante DB_HOST=mysql e APP_PORT=80 no .env (evita portas/hosts legados quebrando containers).
if grep -q '^DB_HOST=' "$ENV_FILE"; then
  sed -i 's/^DB_HOST=.*/DB_HOST=mysql/' "$ENV_FILE"
else
  echo "DB_HOST=mysql" >> "$ENV_FILE"
fi

if grep -q '^APP_PORT=' "$ENV_FILE"; then
  sed -i 's/^APP_PORT=.*/APP_PORT=80/' "$ENV_FILE"
else
  echo "APP_PORT=80" >> "$ENV_FILE"
fi

echo "=== 4. Preparando volume persistente do MySQL (/dados/mysql) ==="
sudo mkdir -p /dados/mysql 2>/dev/null || mkdir -p /dados/mysql 2>/dev/null || true
sudo chmod 777 /dados/mysql 2>/dev/null || chmod 777 /dados/mysql 2>/dev/null || true
echo ">> Diretório /dados/mysql verificado (dados preservados)."

echo "=== 5. Derrubando containers anteriores sem apagar volumes/dados ==="
RUNNING_CONTAINERS="$(compose ps --services --filter "status=running" 2>/dev/null || compose ps -q 2>/dev/null || true)"
if [ -n "$RUNNING_CONTAINERS" ] || docker ps --filter "name=ascent" --filter "name=mysql" -q 2>/dev/null | grep -q .; then
  echo ">> Compose/containers detectados de pé. Derrubando serviços sem apagar volumes..."
  compose down 2>/dev/null || true
else
  compose down 2>/dev/null || true
fi

echo "=== 3. Preparando volume do MySQL (Persistência no EBS em /dados/mysql) ==="
echo "=== 3. Removendo apenas containers legados (fora do compose) ==="
for antigo in mysql; do
  if docker inspect "$antigo" >/dev/null 2>&1; then
    dono="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$antigo" 2>/dev/null || true)"
    if [ -z "$dono" ]; then
      echo ">> Removendo container legado: $antigo"
      docker rm -f "$antigo" >/dev/null 2>&1 || true
    fi
  fi
done

echo "=== 4. Preparando volume do MySQL ==="
# Sem este diretório o compose pode falhar ou subir MySQL sem persistência.
sudo mkdir -p /dados/mysql 2>/dev/null || mkdir -p /dados/mysql 2>/dev/null || true
# Garante que o diretório do banco no EBS secundário existe
if [ "$IS_EC2" = true ]; then
  sudo mkdir -p /dados/mysql
  sudo chmod 777 /dados/mysql 2>/dev/null || true
else
  sudo mkdir -p /dados/mysql 2>/dev/null || mkdir -p /dados/mysql 2>/dev/null || true
  sudo chmod 777 /dados/mysql 2>/dev/null || chmod 777 /dados/mysql 2>/dev/null || true
fi

# Remove apenas containers remanescentes para evitar conflito de nome no Docker daemon
# (Nunca usa -v; dados em /dados/mysql continuam 100% preservados)
echo "=== 4. Validando se o compose está de pé ==="
COMPOSE_ATIVO=false

# Valida se há containers do compose rodando ou com status ativo
RUNNING_CONTAINERS="$(compose ps --services --filter "status=running" 2>/dev/null || compose ps -q 2>/dev/null || true)"
if [ -n "$RUNNING_CONTAINERS" ]; then
  COMPOSE_ATIVO=true
elif docker ps --filter "name=ascent" --filter "name=mysql" -q 2>/dev/null | grep -q .; then
  COMPOSE_ATIVO=true
fi

if [ "$COMPOSE_ATIVO" = true ]; then
  echo ">> Compose/containers detectados de pé. Derrubando serviços sem apagar dados/volumes..."
  compose down 2>/dev/null || true
  echo ">> Compose derrubado com sucesso. Dados preservados em /dados/mysql."
else
  echo ">> O compose não está de pé no momento. Prosseguindo..."
  compose down 2>/dev/null || true
fi
compose down 2>/dev/null || true

# Remove com segurança containers remanescentes para evitar conflito de nome no Docker daemon
# (Nunca usa -v; dados em /dados/mysql continuam 100% preservados)
for c in ascent-mysql ascent-api ascent-logs mysql; do
  if docker inspect "$c" >/dev/null 2>&1; then
    echo ">> Removendo container remanescente '$c' (volumes preservados)..."
    docker rm -f "$c" >/dev/null 2>&1 || true
  fi
done

echo "=== 6. Validando portas e resolvendo conflitos (porta 80 e 8080) ==="
porta_em_uso() {
  local porta="$1"
  if command -v ss &>/dev/null; then
    ss -tlnH "sport = :${porta}" 2>/dev/null | grep -q .
  elif command -v lsof &>/dev/null; then
    lsof -iTCP:"${porta}" -sTCP:LISTEN -P -n &>/dev/null
  else
    return 1
  fi
fi

echo "=== 5. Atualizando imagens Docker (pull) ==="
echo ">> Baixando imagens atualizadas..."
compose pull || true
docker pull lucasveneroso/ascent:ascent-logs || true
docker pull "${APACHEPOI_IMAGE:-lucasveneroso/ascent:ascent-apachepoi-s3}" || true

echo "=== 6. Subindo containers atualizados via docker compose ==="
compose up -d --remove-orphans

if porta_em_uso 80; then
  echo ">> Porta 80 está em uso. Tentando parar servidores web conflitantes (apache2/nginx/httpd/caddy)..."
  for svc in apache2 nginx httpd caddy; do
    if systemctl is-active --quiet "$svc" 2>/dev/null || pgrep -x "$svc" >/dev/null 2>&1; then
      echo ">> Parando serviço conflitante: $svc"
      sudo systemctl stop "$svc" 2>/dev/null || sudo service "$svc" stop 2>/dev/null || true
      sudo systemctl disable "$svc" 2>/dev/null || true
    fi
  done
  sleep 1
fi

if porta_em_uso 80; then
  echo "ERRO: A porta 80 ainda está ocupada por outro processo:"
  ss -tulpn "sport = :80" 2>/dev/null || lsof -iTCP:80 -sTCP:LISTEN -P -n 2>/dev/null || true
  echo ">> Libere a porta 80 antes de rodar o start.sh."
  exit 1
fi
echo ">> Porta 80 livre."

if porta_em_uso 8080; then
  echo ">> AVISO: Porta 8080 (usada pelo ascent-logs) está em uso no host:"
  ss -tulpn "sport = :8080" 2>/dev/null || lsof -iTCP:8080 -sTCP:LISTEN -P -n 2>/dev/null || true
else
  echo ">> Porta 8080 livre para o ascent-logs."
fi

docker rm -f ascent-logs >/dev/null 2>&1 || true
docker run -d \
  --name ascent-logs \
  --network "$NETWORK" \
  --restart unless-stopped \
  -p 8080:8080 \
  --env-file "$ENV_FILE" \
  -e DB_HOST=mysql \
  -e DB_PORT=3306 \
  lucasveneroso/ascent:ascent-logs >/dev/null 2>&1 || {
    echo ">> AVISO: Não foi possível iniciar container ascent-logs."
  }

compose() {
  "${COMPOSE[@]}" --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

echo "=== 7. Subindo MySQL e ascent-api via docker compose ==="
compose up -d --remove-orphans

echo "=== 8. Aguardando o MySQL ficar pronto ==="
MYSQL_ID="$(compose ps -q mysql 2>/dev/null | head -n1)"
if [ -n "$MYSQL_ID" ]; then
  for _ in $(seq 1 60); do
    STATUS="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$MYSQL_ID" 2>/dev/null || echo desconhecido)"
    if [ "$STATUS" = "healthy" ] || [ "$STATUS" = "running" ]; then
      echo ">> MySQL pronto (status: $STATUS)."
      break
    fi
    sleep 2
  done
fi

echo "=== 9. Garantindo schema + dados iniciais no MySQL ==="
if [ -f "$SCRIPT_DIR/database/ascent.sql" ]; then
  DB_USER=$(grep -E "^DB_USER=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '\r')
  DB_PASSWORD=$(grep -E "^DB_PASSWORD=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '\r')
  DB_USER="${DB_USER:-admin}"
  DB_PASSWORD="${DB_PASSWORD:-admin}"

  docker exec -i ascent-mysql mysql -u"$DB_USER" -p"$DB_PASSWORD" < "$SCRIPT_DIR/database/ascent.sql" >/dev/null 2>&1 && \
    echo ">> Schema e dados conferidos com sucesso." || echo ">> AVISO: Não foi possível executar ascent.sql automaticamente."
fi

echo "=== 10. Inicializando ascent-logs ==="
NETWORK=""
if [ -n "$MYSQL_ID" ]; then
  NETWORK="$(docker inspect -f '{{range $nome, $_ := .NetworkSettings.Networks}}{{$nome}}{{end}}' "$MYSQL_ID" 2>/dev/null || true)"
fi
echo "=== 10. Configurando DuckDNS + crontab @reboot ==="
echo "=== 7. Inicializando ascent-logs ==="
if [ -f "$SCRIPT_DIR/start-logs.sh" ]; then
  bash "$SCRIPT_DIR/start-logs.sh" || {
    echo ">> AVISO: Não foi possível iniciar ascent-logs."
  }
else
  echo ">> AVISO: start-logs.sh não encontrado."
fi

NETWORK="$(docker inspect -f '{{range $nome, $_ := .NetworkSettings.Networks}}{{$nome}}{{end}}' "$MYSQL_ID" 2>/dev/null || true)"
NETWORK="${NETWORK:-ascent_ascent}"

docker rm -f "$CONTAINER" >/dev/null 2>&1 || true

echo "[$(date '+%Y-%m-%d %H:%M:%S')] Iniciando $CONTAINER na rede $NETWORK..."
docker run -d \
  --name "$CONTAINER" \
  --network "$NETWORK" \
  --restart unless-stopped \
  -p 8080:8080 \
  --env-file "$ENV_FILE" \
  -e DB_HOST=mysql \
  -e DB_PORT=3306 \
  "$IMAGE"
EOF

chmod +x "$SCRIPT_DIR/start.sh" "$SCRIPT_DIR/start-logs.sh" "$SCRIPT_DIR/apache-po.sh" "$SCRIPT_DIR/setup-duckdns.sh" 2>/dev/null || true
echo ">> Script start-logs.sh gerado (ascent-logs não foi iniciado agora; subirá pelo cron)."

echo "=== 11. Configurando DuckDNS + crontabs ==="
if [ -f "$SCRIPT_DIR/setup-duckdns.sh" ]; then
  bash "$SCRIPT_DIR/setup-duckdns.sh"
else
  echo ">> AVISO: setup-duckdns.sh não encontrado."
fi

CRON_BOOT="@reboot /bin/bash $SCRIPT_DIR/start.sh >> $SCRIPT_DIR/start.log 2>&1"
CRON_LOGS="*/3 * * * * /bin/bash $SCRIPT_DIR/start-logs.sh >> $SCRIPT_DIR/start-logs.log 2>&1"

(
  crontab -l 2>/dev/null | grep -vF "$SCRIPT_DIR/start.sh" | grep -vF "$SCRIPT_DIR/start-logs.sh" || true
  echo "$CRON_BOOT"
  echo "$CRON_LOGS"
) | crontab -
echo ">> Crontab configurado (@reboot para start.sh e a cada 3 minutos para ascent-logs)."

echo ""
echo "=== Sistema Ascent iniciado ==="
echo ""
echo "  API:          http://<IP> (porta 80)"
echo "  Logs:         cron a cada 3 minutos (./start-logs.sh) -> http://<IP>:8080"
echo "  DuckDNS:      crontab a cada minuto"
echo "  Apache POI:   manual via ./apache-po.sh"
echo ""
docker ps --filter "name=ascent" --filter "name=mysql" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
