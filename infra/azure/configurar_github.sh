#!/usr/bin/env bash
# Paso 3 del despliegue: permite que GitHub Actions publique en la web app sin guardar contraseñas (OIDC).
# Crea una aplicación de Entra ID con credencial federada para el entorno "produccion" del repositorio
# y le da el rol Website Contributor solo sobre la web app.
#
#   GRUPO=rg-transporte REPO=MiEmpresa/transporte-interno infra/azure/configurar_github.sh
#
# Si gh (GitHub CLI) está instalado y con sesión, también carga los secretos y la variable del repositorio.
set -euo pipefail
: "${GRUPO:?Defina GRUPO (grupo de recursos)}"
: "${REPO:?Defina REPO (dueño/repositorio en GitHub)}"

web=$(az webapp list -g "$GRUPO" --query "[0].name" -o tsv)
[[ -n "$web" ]] || { echo "No hay web app en $GRUPO: ejecute antes crear_recursos.sh"; exit 1; }
web_id=$(az webapp show -g "$GRUPO" -n "$web" --query id -o tsv)
tenant=$(az account show --query tenantId -o tsv)
suscripcion=$(az account show --query id -o tsv)

nombre="github-publicacion-${web}"
app_id=$(az ad app list --display-name "$nombre" --query "[0].appId" -o tsv)
if [[ -z "$app_id" ]]; then
  app_id=$(az ad app create --display-name "$nombre" --query appId -o tsv)
  az ad sp create --id "$app_id" -o none
fi

credencial=$(cat <<JSON
{"name": "github-produccion",
 "issuer": "https://token.actions.githubusercontent.com",
 "subject": "repo:${REPO}:environment:produccion",
 "audiences": ["api://AzureADTokenExchange"]}
JSON
)
if ! az ad app federated-credential list --id "$app_id" --query "[?name=='github-produccion']" -o tsv | grep -q .; then
  az ad app federated-credential create --id "$app_id" --parameters "$credencial" -o none
fi

# La entidad de servicio recién creada puede tardar en propagarse.
for intento in 1 2 3 4 5 6; do
  if az role assignment create --assignee "$app_id" --role "Website Contributor" --scope "$web_id" -o none 2>/dev/null; then
    break
  fi
  [[ $intento == 6 ]] && { echo "No se pudo asignar el rol; reintente en unos minutos."; exit 1; }
  sleep 10
done

echo
echo "Publicación desde GitHub configurada para $REPO (entorno 'produccion')."
if command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
  gh secret set AZURE_CLIENT_ID --repo "$REPO" --body "$app_id"
  gh secret set AZURE_TENANT_ID --repo "$REPO" --body "$tenant"
  gh secret set AZURE_SUBSCRIPTION_ID --repo "$REPO" --body "$suscripcion"
  gh variable set AZURE_WEBAPP_NAME --repo "$REPO" --body "$web"
  echo "Secretos y variable cargados en el repositorio."
else
  cat <<FIN
Cargue en GitHub (Settings → Secrets and variables → Actions):
  Secretos:  AZURE_CLIENT_ID=$app_id
             AZURE_TENANT_ID=$tenant
             AZURE_SUBSCRIPTION_ID=$suscripcion
  Variable:  AZURE_WEBAPP_NAME=$web
FIN
fi
echo "Cree además el entorno 'produccion' (Settings → Environments); puede exigir aprobación antes de publicar."
echo "Luego: Actions → Publicar en Azure → Run workflow."
