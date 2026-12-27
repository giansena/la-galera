#!/usr/bin/env bash
# =============================================================================
# deploy-azure.sh — Build + Zip Deploy de La Galera (React + Vite + PWA)
# hacia Azure App Service Linux "la-galera" mediante Kudu (/api/zipdeploy).
#
# El ZIP contiene: package.json + server.cjs + api.cjs + db.cjs (desde deploy/),
# node_modules/ de producción (express, mssql, dotenv) y dist/.
# App Service Linux (stack Node) ejecuta `npm start` => node server.cjs,
# que expone la API /api/* sobre Azure SQL y sirve dist/ con fallback SPA.
#
# Uso:
#   ./deploy-azure.sh                  # build limpio + deploy
#   ./deploy-azure.sh --skip-build     # reutiliza dist/ existente
#   ./deploy-azure.sh --dry-run        # arma deploy.zip pero no lo sube
#
# Credenciales (en orden de prioridad, NUNCA hardcodeadas en el repo):
#   1. Variables de entorno AZURE_DEPLOY_USER / AZURE_DEPLOY_PASS
#   2. Archivo .env.deploy (ignorado por git) con esas dos variables
#   3. Archivo *.PublishSettings.xml / .txt en la raíz (ignorado por git)
#
# Configuración SQL (SQL_SERVER, SQL_DATABASE, SQL_USER, SQL_PASSWORD): App Settings
# del App Service (portal / az). En local se leen de .env (ignorado por git).
# Nunca viajan dentro del ZIP ni al frontend.
# =============================================================================
set -euo pipefail

# ----------------------------------------------------------------------------
# Configuración
# ----------------------------------------------------------------------------
APP_NAME="la-galera"
SITE_URL="https://la-galera-aqcsgdfsegbfdkcu.westus3-01.azurewebsites.net"
SCM_URL="https://la-galera-aqcsgdfsegbfdkcu.scm.westus3-01.azurewebsites.net"
ZIP_FILE="deploy.zip"
DIST_DIR="dist"
RUNTIME_DIR="deploy"          # server.cjs + package.json que van a la raíz del ZIP
STAGE_DIR=".deploy-stage"     # carpeta temporal donde se arma el contenido del ZIP

SKIP_BUILD=0
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    --dry-run)    DRY_RUN=1 ;;
    -h|--help)    sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Argumento desconocido: $arg" >&2; exit 2 ;;
  esac
done

cd "$(dirname "$0")"

log()  { printf '\033[1;34m▶ %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✔ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m⚠ %s\033[0m\n' "$*" >&2; }
die()  { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

cleanup() { rm -rf "$ZIP_FILE" "$STAGE_DIR"; }
trap cleanup EXIT

# ----------------------------------------------------------------------------
# 0. Prerrequisitos
# ----------------------------------------------------------------------------
for bin in node npm zip curl; do
  command -v "$bin" >/dev/null 2>&1 || die "Falta '$bin' en el PATH."
done

# ----------------------------------------------------------------------------
# 1. Credenciales
# ----------------------------------------------------------------------------
AZURE_DEPLOY_USER="${AZURE_DEPLOY_USER:-}"
AZURE_DEPLOY_PASS="${AZURE_DEPLOY_PASS:-}"

if [[ -z "$AZURE_DEPLOY_USER" || -z "$AZURE_DEPLOY_PASS" ]] && [[ -f .env.deploy ]]; then
  log "Leyendo credenciales desde .env.deploy"
  # shellcheck disable=SC1091
  set -a; source .env.deploy; set +a
fi

if [[ -z "$AZURE_DEPLOY_USER" || -z "$AZURE_DEPLOY_PASS" ]]; then
  PUBLISH_FILE="$(ls -1 ./*.PublishSettings.xml ./*.PublishSettings.txt ./*.PublishSettings 2>/dev/null | head -n1 || true)"
  if [[ -n "$PUBLISH_FILE" ]]; then
    log "Parseando credenciales de $PUBLISH_FILE (perfil ZipDeploy)"
    # Toma el perfil ZipDeploy; si no existe, el primero que tenga userName/userPWD.
    PROFILE_LINE="$(grep -o '<publishProfile[^>]*publishMethod="ZipDeploy"[^>]*>' "$PUBLISH_FILE" | head -n1 || true)"
    [[ -z "$PROFILE_LINE" ]] && PROFILE_LINE="$(grep -o '<publishProfile[^>]*userPWD=[^>]*>' "$PUBLISH_FILE" | head -n1 || true)"
    AZURE_DEPLOY_USER="$(sed -n 's/.*userName="\([^"]*\)".*/\1/p' <<<"$PROFILE_LINE")"
    AZURE_DEPLOY_PASS="$(sed -n 's/.*userPWD="\([^"]*\)".*/\1/p' <<<"$PROFILE_LINE")"
    # El XML escapa el '$' del usuario como &#36; en algunos exports
    AZURE_DEPLOY_USER="${AZURE_DEPLOY_USER//&#36;/\$}"
  fi
fi

if (( DRY_RUN == 0 )) && [[ -z "$AZURE_DEPLOY_USER" || -z "$AZURE_DEPLOY_PASS" ]]; then
  die "Sin credenciales. Exportá AZURE_DEPLOY_USER y AZURE_DEPLOY_PASS, creá .env.deploy o dejá el .PublishSettings.xml en la raíz."
fi

# Aviso de seguridad: no subir archivos sensibles al repo
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  for f in ./*.PublishSettings* ./.env.deploy; do
    [[ -e "$f" ]] || continue
    if git check-ignore -q "$f"; then
      warn "Hay un archivo sensible en disco ($f). Está ignorado por git, NO lo agregues manualmente."
    else
      die "$f NO está ignorado por git. Agregalo a .gitignore antes de continuar."
    fi
  done
fi

# ----------------------------------------------------------------------------
# 2. Build limpio
# ----------------------------------------------------------------------------
if (( SKIP_BUILD == 0 )); then
  log "Instalando dependencias (npm ci)"
  if [[ -f package-lock.json ]]; then npm ci; else npm install; fi

  log "Compilando (npm run build)"
  rm -rf "$DIST_DIR"
  npm run build
else
  warn "--skip-build: se reutiliza $DIST_DIR/ existente"
fi

[[ -f "$DIST_DIR/index.html" ]]          || die "No existe $DIST_DIR/index.html. El build falló o está incompleto."
[[ -f "$RUNTIME_DIR/server.cjs" ]]       || die "Falta $RUNTIME_DIR/server.cjs (servidor para App Service Linux)."
[[ -f "$RUNTIME_DIR/api.cjs" ]]          || die "Falta $RUNTIME_DIR/api.cjs (API REST sobre Azure SQL)."
[[ -f "$RUNTIME_DIR/db.cjs" ]]           || die "Falta $RUNTIME_DIR/db.cjs (pool de conexión mssql)."
[[ -f "$RUNTIME_DIR/package.json" ]]     || die "Falta $RUNTIME_DIR/package.json (define 'npm start' y dependencias)."
[[ -f "$RUNTIME_DIR/package-lock.json" ]] || die "Falta $RUNTIME_DIR/package-lock.json (ejecutá: cd deploy && npm install --package-lock-only)."
[[ -f "$DIST_DIR/sw.js" ]]               || warn "No se encontró $DIST_DIR/sw.js; la PWA no tendrá Service Worker."
for f in server.cjs api.cjs db.cjs; do
  node --check "$RUNTIME_DIR/$f" || die "$RUNTIME_DIR/$f tiene errores de sintaxis."
done
ok "Build verificado"

# ----------------------------------------------------------------------------
# 3. Empaquetado: raíz del ZIP = package.json + *.cjs + node_modules (prod) + dist/
#    Se instalan las dependencias de producción en el stage para no depender
#    del build remoto (Oryx) de App Service.
# ----------------------------------------------------------------------------
log "Generando $ZIP_FILE"
rm -rf "$ZIP_FILE" "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp "$RUNTIME_DIR/server.cjs" "$RUNTIME_DIR/api.cjs" "$RUNTIME_DIR/db.cjs" \
   "$RUNTIME_DIR/package.json" "$RUNTIME_DIR/package-lock.json" "$STAGE_DIR/"
cp -R "$DIST_DIR" "$STAGE_DIR/dist"
log "Instalando dependencias de producción del runtime (express, mssql, dotenv)"
( cd "$STAGE_DIR" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error )
( cd "$STAGE_DIR" && zip -q -r -X "../$ZIP_FILE" . -x '*.map' '.DS_Store' )
rm -rf "$STAGE_DIR"
ok "$ZIP_FILE listo ($(du -h "$ZIP_FILE" | cut -f1))"

if (( DRY_RUN == 1 )); then
  trap - EXIT
  ok "--dry-run: $ZIP_FILE queda en disco para inspección. No se subió nada."
  exit 0
fi

# ----------------------------------------------------------------------------
# 4. Credenciales Kudu (netrc temporal para no exponerlas en `ps`)
# ----------------------------------------------------------------------------
NETRC_TMP="$(mktemp)"
chmod 600 "$NETRC_TMP"
printf 'machine %s login %s password %s\n' \
  "${SCM_URL#https://}" "$AZURE_DEPLOY_USER" "$AZURE_DEPLOY_PASS" > "$NETRC_TMP"
trap 'rm -rf "$ZIP_FILE" "$STAGE_DIR" "$NETRC_TMP"' EXIT

# ----------------------------------------------------------------------------
# 4b. Variables SQL_* (SQL_SERVER, SQL_DATABASE, SQL_USER, SQL_PASSWORD)
#     Se configuran como App Settings en el portal / az (NO viajan en el ZIP):
#       az webapp config appsettings set -g <RG> -n la-galera --settings \
#         SQL_SERVER=... SQL_DATABASE=... SQL_USER=... SQL_PASSWORD=...
#     Kudu no puede escribir App Settings, por eso este script no lo intenta.
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------------
# 5. Zip Deploy vía Kudu
# ----------------------------------------------------------------------------
log "Subiendo a $APP_NAME ($SCM_URL/api/zipdeploy)"

HTTP_CODE="$(curl --fail --silent --show-error \
  --netrc-file "$NETRC_TMP" \
  -X POST "$SCM_URL/api/zipdeploy?isAsync=false" \
  -H 'Content-Type: application/zip' \
  --data-binary @"$ZIP_FILE" \
  --max-time 600 \
  -o /dev/null -w '%{http_code}')" || die "Zip Deploy falló. Revisá credenciales (perfil de publicación) y que la app esté corriendo."

ok "Kudu respondió HTTP $HTTP_CODE — deploy aceptado"

# ----------------------------------------------------------------------------
# 6. Verificación (el contenedor Linux puede tardar 20-60 s en reiniciar;
#    mientras tanto puede seguir respondiendo 200 la versión anterior)
# ----------------------------------------------------------------------------
log "Verificando $SITE_URL"
STATUS=000
for i in 1 2 3 4 5 6 7 8 9; do
  STATUS="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$SITE_URL" || echo 000)"
  # Nuestro server.cjs siempre manda no-store en index.html; el placeholder de Azure no.
  if [[ "$STATUS" == "200" ]] && curl -sI --max-time 30 "$SITE_URL" | grep -qi 'cache-control:.*no-store'; then
    break
  fi
  warn "Intento $i/9: HTTP $STATUS (todavía no sirve la nueva versión), reintentando en 10 s..."
  sleep 10
done
if [[ "$STATUS" == "200" ]]; then
  curl -sI --max-time 30 "$SITE_URL" | head -n 15
  ok "Sitio respondiendo con HTTP $STATUS desde la nueva versión"
  log "Verificando API $SITE_URL/api/health (la DB serverless puede tardar en despertar)"
  HEALTH="$(curl -s --max-time 90 "$SITE_URL/api/health" || echo '{"ok":false}')"
  echo "  $HEALTH"
  if grep -q '"ok":true' <<<"$HEALTH"; then
    ok "API conectada a Azure SQL"
  else
    warn "La API no pudo conectarse a Azure SQL. Revisá los App Settings SQL_SERVER/SQL_DATABASE/SQL_USER/SQL_PASSWORD y el firewall del servidor SQL ('Permitir que los servicios de Azure accedan')."
  fi
elif [[ "$STATUS" == "000" ]]; then
  warn "No se pudo alcanzar $SITE_URL desde esta máquina (¿red restringida?). Verificalo en el navegador."
else
  warn "El sitio respondió HTTP $STATUS. Revisá Log stream en el portal (App Service → Log stream)."
fi

ok "Deploy de $APP_NAME finalizado."
