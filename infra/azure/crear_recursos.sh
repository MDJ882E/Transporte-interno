#!/usr/bin/env bash
# Paso 1 y 2 del despliegue: crea los recursos de Azure con main.bicep y deja listo el SQL de permisos de la app.
# Lo ejecuta TI con Azure CLI (az login) desde la raíz del repositorio.
#
#   GRUPO=rg-transporte REGION=eastus2 ADMIN_SQL_GRUPO="DBA Transporte" infra/azure/crear_recursos.sh
#
# Variables opcionales: SKU_PLAN (B1 por defecto), SKU_BASE (S0), DIAS_RESPALDO (14), PREFIJO (transporte).
# Se puede volver a ejecutar: conserva la clave de sesiones existente para no cerrar la sesión de los teléfonos.
set -euo pipefail
: "${GRUPO:?Defina GRUPO (grupo de recursos)}"
: "${REGION:?Defina REGION (por ejemplo eastus2)}"
: "${ADMIN_SQL_GRUPO:?Defina ADMIN_SQL_GRUPO (grupo de Entra ID que administra la base)}"
cd "$(dirname "$0")/../.."

echo "Suscripción activa:"
az account show --query "{nombre:name, id:id}" -o table
read -r -p "¿Crear los recursos en esta suscripción? (s/N) " ok
[[ "$ok" == "s" || "$ok" == "S" ]] || { echo "Cancelado."; exit 1; }

objeto=$(az ad group show --group "$ADMIN_SQL_GRUPO" --query id -o tsv)
az group create --name "$GRUPO" --location "$REGION" -o none

# Reusar la clave de sesiones si la app ya existe.
web_actual=$(az webapp list -g "$GRUPO" --query "[0].name" -o tsv 2>/dev/null || true)
secreto=""
if [[ -n "$web_actual" ]]; then
  secreto=$(az webapp config appsettings list -g "$GRUPO" -n "$web_actual" \
    --query "[?name=='JWT_SECRET'].value | [0]" -o tsv)
fi
[[ -n "$secreto" ]] || secreto=$(openssl rand -hex 32)

parametros=(
  adminSqlNombre="$ADMIN_SQL_GRUPO" adminSqlObjectId="$objeto" adminSqlTipo=Group jwtSecret="$secreto"
  prefijo="${PREFIJO:-transporte}" skuPlan="${SKU_PLAN:-B1}" skuBase="${SKU_BASE:-S0}"
  diasRespaldo="${DIAS_RESPALDO:-14}"
)
salida=$(az deployment group create -g "$GRUPO" --name transporte \
  --template-file infra/azure/main.bicep --parameters "${parametros[@]}" \
  --query properties.outputs -o json)

valor() { python3 -c "import json,sys; print(json.load(sys.stdin)['$1']['value'])" <<<"$salida"; }
web=$(valor nombreWebApp)
url=$(valor urlApp)
servidor=$(valor servidorSql)
base=$(valor baseDatos)

archivo="permisos_${web}.sql"
sed "s/<nombre-web-app>/${web}/g" infra/azure/permisos_app.sql > "$archivo"

cat <<FIN

Recursos listos.
  Web app:      $web
  URL:          $url
  Servidor SQL: $servidor
  Base:         $base

Siguiente paso (2): dar acceso a la app sobre la base. Como miembro de "$ADMIN_SQL_GRUPO":
  sqlcmd -S $servidor -d $base --authentication-method ActiveDirectoryDefault -i $archivo
  (o pegue el contenido de $archivo en el editor de consultas de la base, en el portal de Azure)

Después (3): GRUPO=$GRUPO REPO=<dueño>/<repositorio> infra/azure/configurar_github.sh
FIN
