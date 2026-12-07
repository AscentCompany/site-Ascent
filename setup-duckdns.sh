#!/bin/bash
# =============================================================
# setup-duckdns.sh — Configura DuckDNS
# Domínio padrão: ascent-aviacao.duckdns.org
#
# Variáveis opcionais (ambiente ou .env):
#   DUCKDNS_TOKEN  - token do DuckDNS
#   DUCKDNS_DOMAIN - subdomínio (sem .duckdns.org)
#   DUCKDNS_IP     - IP fixo; vazio = auto-detectar IP público
# =============================================================
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"

# Carrega .env se existir (não sobrescreve variáveis já exportadas)
if [ -f "$ENV_FILE" ]; then
  while IFS='=' read -r chave valor; do
    case "$chave" in
      DUCKDNS_TOKEN|DUCKDNS_DOMAIN|DUCKDNS_IP)
        if [ -z "${!chave:-}" ]; then
          valor="${valor%$'\r'}"
          export "$chave=$valor"
        fi
        ;;
    esac
  done < "$ENV_FILE"
fi

TOKEN="${DUCKDNS_TOKEN:-d4e34aaf-78c5-46dc-8ca5-5ac210a36b42}"
DOMAIN="${DUCKDNS_DOMAIN:-ascent-aviacao}"
EC2_IP="${DUCKDNS_IP:-}"
DUCK_DIR="${DUCKDNS_DIR:-$HOME/duckdns}"

if ! command -v curl &>/dev/null; then
  echo "ERRO: curl não encontrado. Instale curl antes de configurar o DuckDNS." >&2
  exit 1
fi

echo "=== 1. Criando diretorio e script do DuckDNS ==="
mkdir -p "$DUCK_DIR"

# IP vazio => DuckDNS detecta automaticamente o IP público de origem.
cat << EOF > "$DUCK_DIR/duck.sh"
#!/bin/bash
echo url="https://www.duckdns.org/update?domains=${DOMAIN}&token=${TOKEN}&ip=${EC2_IP}&verbose=true" | curl -fsS -o "${DUCK_DIR}/duck.log" -K -
EOF

chmod 700 "$DUCK_DIR/duck.sh"

echo "=== 2. Testando atualizacao do DuckDNS ==="
"$DUCK_DIR/duck.sh" || true
sleep 1

if grep -q "OK" "$DUCK_DIR/duck.log" 2>/dev/null; then
    echo ">> DuckDNS OK! IP atualizado com sucesso."
else
    echo ">> ATENCAO: resposta do DuckDNS:"
    cat "$DUCK_DIR/duck.log" 2>/dev/null || echo "(sem log)"
    echo ">> Verifique token, dominio e conectividade com a internet."
fi

echo "=== 3. Agendando no cron (a cada minuto) ==="
if command -v crontab &>/dev/null; then
  CRON_JOB="* * * * * $DUCK_DIR/duck.sh >/dev/null 2>&1"
  ( crontab -l 2>/dev/null | grep -v "$DUCK_DIR/duck.sh" ; echo "$CRON_JOB" ) | crontab -
  echo ">> Cron configurado."
else
  echo ">> AVISO: crontab não encontrado; pulei agendamento automático."
fi

echo "=== 4. Verificando dominio ==="
if command -v dig &>/dev/null; then
  echo ">> DNS: $(dig +short "$DOMAIN.duckdns.org" 2>/dev/null || echo 'aguardando propagacao...')"
else
  echo ">> DNS: verificação pulada (dig não instalado)."
fi

echo ""
echo "=== DuckDNS configurado ==="
if [ -n "$EC2_IP" ]; then
  echo "  IP fixo: $EC2_IP"
else
  echo "  IP: auto-detectado pelo DuckDNS"
fi
echo "  Dominio: http://${DOMAIN}.duckdns.org"
echo "  Script:  $DUCK_DIR/duck.sh"
echo "  Log:     $DUCK_DIR/duck.log"
echo "  Cron:    a cada minuto (se crontab disponível)"
