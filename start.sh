#!/bin/bash

if [ -z "${BASH_VERSION:-}" ]; then
  echo "ERRO: Este script precisa ser executado com bash (ex: bash ./start.sh)." >&2
  exit 1
fi

# Auto-corrige CRLF caso o arquivo tenha sido transferido de Windows.
if command -v sed &>/dev/null && sed -n '1p' "$0" | grep -q $'\r'; then
  echo ">> Detectado CRLF no script. Convertendo para LF e reiniciando..." >&2
  if sed -i 's/\r$//' "$0"; then
    exec bash "$0" "$@"
  fi
  echo ">> AVISO: Não foi possível converter CRLF automaticamente. Use: sed -i 's/\r$//' start.sh" >&2
fi

set -e

# =============================================================
# start.sh — Inicializa o sistema Ascent do zero (apenas Linux):
#   1. Valida SO Linux, dependências base, Docker e Docker Compose (instala se faltar)
#   2. Atualiza repositório via git pull
#   3. Configura ambiente (.env)
#   4. Prepara volume persistente (/dados/mysql)
#   5. Derruba containers anteriores sem apagar volumes/dados
#   6. Valida portas (80 e 8080) e resolve conflitos
#   7. Atualiza imagens Docker via pull
#   8. Sobe a stack (MySQL + API) via docker compose
#   9. Aguarda o MySQL ficar pronto
#  10. Aplica schema e dados base se necessário (idempotente)
#  11. Gera o script start-logs.sh (ascent-logs NÃO sobe aqui)
#  12. Configura DuckDNS e crontabs (@reboot + ascent-logs */3)
#
# Logs (ascent-logs): inicializado via cron a cada 3 minutos (./start-logs.sh)
# Importação ANAC (Apache POI): inicialização manual via ./apache-po.sh
# =============================================================

if [ "$(uname -s)" != "Linux" ]; then
  echo "ERRO: Este script suporta apenas sistemas operacionais Linux."
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

ENV_FILE="$SCRIPT_DIR/.env"
COMPOSE_FILE="$SCRIPT_DIR/docker-compose.yml"
PROJECT_NAME="ascent"
export COMPOSE_PROJECT_NAME="$PROJECT_NAME"

if [ ! -f "$COMPOSE_FILE" ]; then
  echo "ERRO: docker-compose.yml não encontrado em $SCRIPT_DIR. Execute o script a partir da raiz do repositório." >&2
  exit 1
fi

run_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif command -v sudo &>/dev/null; then
    sudo "$@"
  else
    echo "ERRO: Execute como root ou instale 'sudo' para executar: $*"
    exit 1
  fi
}

APT_UPDATED=false
instalar_pacote() {
  local pacote="$1"
  if command -v apt-get &>/dev/null; then
    if [ "$APT_UPDATED" = false ]; then
      run_root apt-get update
      APT_UPDATED=true
    fi
    run_root env DEBIAN_FRONTEND=noninteractive apt-get install -y "$pacote"
  elif command -v dnf &>/dev/null; then
    run_root dnf install -y "$pacote"
  elif command -v yum &>/dev/null; then
    run_root yum install -y "$pacote"
  elif command -v apk &>/dev/null; then
    run_root apk add --no-cache "$pacote"
  elif command -v pacman &>/dev/null; then
    run_root pacman -Sy --noconfirm "$pacote"
  else
    echo "ERRO: Gerenciador de pacotes não suportado para instalar '$pacote'. Instale manualmente e rode novamente."
    exit 1
  fi
}

echo "=== 1. Validando dependências do sistema, Docker e Docker Compose ==="

# 1.1 Dependências base (curl, ca-certificates, git, flock, ss/lsof, cron)
if command -v apt-get &>/dev/null; then
  if ! command -v curl &>/dev/null || [ ! -d /etc/ssl/certs ]; then
    echo ">> Instalando dependências base (curl/ca-certificates)..."
    instalar_pacote ca-certificates
    if ! command -v curl &>/dev/null; then
      instalar_pacote curl
    fi
  fi
elif ! command -v curl &>/dev/null; then
  echo ">> curl não encontrado. Instalando..."
  instalar_pacote curl
fi

if ! command -v git &>/dev/null; then
  echo ">> git não encontrado. Instalando..."
  instalar_pacote git
fi

if ! command -v flock &>/dev/null; then
  echo ">> flock não encontrado. Instalando util-linux..."
  instalar_pacote util-linux
fi

LOCK_FILE="$SCRIPT_DIR/.start.lock"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo ">> Outra execução do start.sh já está em andamento. Nada a fazer."
  exit 0
fi

if ! command -v ss &>/dev/null && ! command -v lsof &>/dev/null; then
  echo ">> ss/lsof não encontrados. Instalando ferramenta de rede..."
  if command -v apt-get &>/dev/null; then
    instalar_pacote iproute2
  elif command -v dnf &>/dev/null || command -v yum &>/dev/null; then
    instalar_pacote iproute
  else
    instalar_pacote lsof
  fi
fi

if ! command -v crontab &>/dev/null; then
  echo ">> cron/crontab não encontrado. Instalando..."
  if command -v apt-get &>/dev/null; then
    instalar_pacote cron
  elif command -v dnf &>/dev/null || command -v yum &>/dev/null; then
    instalar_pacote cronie
  elif command -v apk &>/dev/null; then
    instalar_pacote dcron
  elif command -v pacman &>/dev/null; then
    instalar_pacote cronie
  fi
fi

for cron_svc in cron crond; do
  if command -v systemctl &>/dev/null && systemctl list-unit-files 2>/dev/null | grep -q "^${cron_svc}\.service"; then
    run_root systemctl enable --now "$cron_svc" >/dev/null 2>&1 || true
    break
  elif command -v service &>/dev/null; then
    run_root service "$cron_svc" start >/dev/null 2>&1 || true
  fi
done

# 1.2 Docker Engine
if ! command -v docker &>/dev/null; then
  echo ">> Docker não encontrado. Instalando Docker Engine..."
  OS_ID=""
  if [ -f /etc/os-release ]; then
    OS_ID="$(. /etc/os-release && echo "${ID:-}")"
  fi

  if [ "$OS_ID" = "amzn" ]; then
    instalar_pacote docker
  else
    curl -fsSL https://get.docker.com | run_root sh || {
      echo ">> Falha no script oficial get.docker.com; tentando pelo gerenciador de pacotes..."
      if command -v apt-get &>/dev/null; then
        instalar_pacote docker.io
      else
        instalar_pacote docker
      fi
    }
  fi
fi

# Garante que o daemon do Docker esteja ativo
if ! run_root docker info &>/dev/null; then
  echo ">> Iniciando serviço do Docker..."
  if command -v systemctl &>/dev/null; then
    run_root systemctl enable --now docker >/dev/null 2>&1 || true
  fi
  if ! run_root docker info &>/dev/null && command -v service &>/dev/null; then
    run_root service docker start >/dev/null 2>&1 || true
  fi
  sleep 2
fi

if ! run_root docker info &>/dev/null; then
  echo "ERRO: Docker daemon não está respondendo. Verifique a instalação do Docker."
  exit 1
fi

# Adiciona usuário atual ao grupo docker (para execuções futuras sem sudo)
if [ "$(id -u)" -ne 0 ] && [ -n "${USER:-}" ]; then
  if ! id -nG "$USER" 2>/dev/null | grep -qw docker; then
    run_root groupadd -f docker 2>/dev/null || true
    run_root usermod -aG docker "$USER" 2>/dev/null || true
    echo ">> Usuário '$USER' adicionado ao grupo 'docker'."
  fi
fi

# Usa sudo transparentemente nesta sessão se o usuário ainda não tiver permissão no socket
USE_SUDO_DOCKER=false
if ! command docker info &>/dev/null; then
  USE_SUDO_DOCKER=true
fi

docker() {
  if [ "$USE_SUDO_DOCKER" = true ]; then
    sudo docker "$@"
  else
    command docker "$@"
  fi
}

# 1.3 Docker Compose
if docker compose version &>/dev/null; then
  if [ "$USE_SUDO_DOCKER" = true ]; then
    COMPOSE=(sudo docker compose)
  else
    COMPOSE=(command docker compose)
  fi
elif command -v docker-compose &>/dev/null; then
  if [ "$USE_SUDO_DOCKER" = true ]; then
    COMPOSE=(sudo docker-compose)
  else
    COMPOSE=(command docker-compose)
  fi
else
  echo ">> docker compose não encontrado. Instalando plugin..."
  ARCH="$(uname -m)"
  PLUGIN_DIR="/usr/local/lib/docker/cli-plugins"
  run_root mkdir -p "$PLUGIN_DIR"
  run_root curl -fsSL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-${ARCH}" \
    -o "$PLUGIN_DIR/docker-compose"
  run_root chmod +x "$PLUGIN_DIR/docker-compose"

  if docker compose version &>/dev/null; then
    if [ "$USE_SUDO_DOCKER" = true ]; then
      COMPOSE=(sudo docker compose)
    else
      COMPOSE=(command docker compose)
    fi
    echo ">> Plugin docker compose instalado com sucesso!"
  else
    echo "ERRO: Não foi possível instalar docker compose. Abortando."
    exit 1
  fi
fi

compose() {
  "${COMPOSE[@]}" --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

echo ">> Todas as dependências base, Docker e Docker Compose estão prontas."

echo "=== 2. Atualizando repositório ==="
if [ -d "$SCRIPT_DIR/.git" ]; then
  git config --global --add safe.directory "$SCRIPT_DIR" 2>/dev/null || true
  git pull origin develop 2>/dev/null || git pull 2>/dev/null || true
else
  echo ">> Diretório .git não encontrado. Pulando git pull."
fi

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

# =============================================================
# DuckDNS (opcional) — usado por ./setup-duckdns.sh
# DUCKDNS_IP vazio = auto-detecta o IP público do servidor.
# =============================================================
DUCKDNS_TOKEN=
DUCKDNS_DOMAIN=ascent-aviacao
DUCKDNS_IP=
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
run_root mkdir -p /dados/mysql
run_root chmod 777 /dados/mysql
echo ">> Diretório /dados/mysql verificado (dados preservados)."

echo "=== 5. Derrubando containers anteriores sem apagar volumes/dados ==="
RUNNING_CONTAINERS="$(compose ps --services --filter "status=running" 2>/dev/null || compose ps -q 2>/dev/null || true)"
if [ -n "$RUNNING_CONTAINERS" ] || docker ps --filter "name=ascent" --filter "name=mysql" -q 2>/dev/null | grep -q .; then
  echo ">> Compose/containers detectados de pé. Derrubando serviços sem apagar volumes..."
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
    if ss -Hln 2>/dev/null | grep -q .; then
      ss -Hln "sport = :${porta}" 2>/dev/null | grep -q .
    else
      ss -lnt 2>/dev/null | awk -v p=":${porta}" '$4 ~ p"$" {found=1} END {exit !found}'
    fi
  elif command -v lsof &>/dev/null; then
    lsof -iTCP:"${porta}" -sTCP:LISTEN -P -n &>/dev/null
  else
    return 1
  fi
}

if porta_em_uso 80; then
  echo ">> Porta 80 está em uso. Tentando parar servidores web conflitantes (apache2/nginx/httpd/caddy)..."
  for svc in apache2 nginx httpd caddy; do
    if (command -v systemctl &>/dev/null && systemctl is-active --quiet "$svc" 2>/dev/null) || pgrep -x "$svc" >/dev/null 2>&1; then
      echo ">> Parando serviço conflitante: $svc"
      run_root systemctl stop "$svc" 2>/dev/null || run_root service "$svc" stop 2>/dev/null || true
      run_root systemctl disable "$svc" 2>/dev/null || true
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

echo "=== 7. Atualizando imagens Docker (pull) ==="
compose pull || true
docker pull lucasveneroso/ascent:ascent-logs || true
docker pull "${APACHEPOI_IMAGE:-lucasveneroso/ascent:ascent-apachepoi-s3}" || true

echo "=== 8. Subindo MySQL e ascent-api via docker compose ==="
compose up -d --remove-orphans

echo "=== 9. Aguardando o MySQL ficar pronto ==="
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

echo "=== 10. Garantindo schema + dados iniciais no MySQL ==="
if [ -f "$SCRIPT_DIR/database/ascent.sql" ]; then
  DB_USER=$(grep -E "^DB_USER=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '\r')
  DB_PASSWORD=$(grep -E "^DB_PASSWORD=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '\r')
  DB_USER="${DB_USER:-admin}"
  DB_PASSWORD="${DB_PASSWORD:-admin}"

  docker exec -i ascent-mysql mysql -u"$DB_USER" -p"$DB_PASSWORD" < "$SCRIPT_DIR/database/ascent.sql" >/dev/null 2>&1 && \
    echo ">> Schema e dados conferidos com sucesso." || echo ">> AVISO: Não foi possível executar ascent.sql automaticamente."
fi

echo "=== 11. Gerando script de inicialização do ascent-logs (via cron) ==="
cat << 'EOF' > "$SCRIPT_DIR/start-logs.sh"
#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"
LOCK_FILE="$SCRIPT_DIR/.start-logs.lock"
CONTAINER="ascent-logs"
IMAGE="${LOGS_IMAGE:-lucasveneroso/ascent:ascent-logs}"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

if [ ! -f "$ENV_FILE" ]; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] ERRO: .env não encontrado em $SCRIPT_DIR"
  exit 1
fi

if [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" = "true" ]; then
  exit 0
fi

MYSQL_ID="$(docker ps -q --filter "name=^/ascent-mysql$" | head -n1)"
if [ -z "$MYSQL_ID" ]; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] ascent-mysql não está rodando. Aguardando próximo ciclo."
  exit 0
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

echo "=== 12. Configurando DuckDNS + crontabs ==="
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
