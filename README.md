# Transporte interno

Aplicación para registrar y medir el transporte interno de flor en las sedes **Olas (OL)** y **Manantiales (MT)**, que usan cable vía, y **Caribe (FE)**, que usa tractor.

El estudio de capacidad de Olas (noviembre de 2025) encontró que el 44 % del tiempo del transportador es espera en el bloque. La app sirve para medir esa espera todos los días y para avisar cuándo una garrucha está lista. No acelera el cable vía ni el tractor.

## Cómo funciona en el piloto

```
Bloque (anotador, celular)            Poscosecha (sistema actual)       Jefe de sede (computador)
1. Garrucha al 90 %   ─┐              Lectura de código de barras        Importa el archivo de lecturas
2. Llegó el transportador ├─► servidor ◄── al llegar: empleado,      ──►  y ve el tablero del día
3. Salió con N baldes por cuenta ─┘     ramos/baldes, hora
```

- El **anotador del bloque** (rol líder de corte) marca tres momentos por garrucha. Funciona sin señal: lo registrado queda en el teléfono y se envía al volver la cobertura.
- La **llegada a poscosecha** se toma del informe de detalle del sistema de código de barras. La app une cada lectura con la última salida del mismo transportador (máximo 2 horas antes).
- El **tablero** calcula los indicadores a partir de esas horas. Ningún tiempo se digita.

El transportador no necesita teléfono en el piloto. Si más adelante lo lleva, la pantalla "Mi turno" le permite registrar sus propios eventos.

## Roles

| Rol | Qué hace | Qué ve |
| --- | --- | --- |
| Transportador | Turno, viajes, esperas y fallas (opcional en el piloto) | Sus llamados y su viaje en curso |
| Líder de corte (anotador) | Llamados, llegada del transportador, salida con contenido, fallas | Sus bloques y el tablero de la sede |
| Recibidor de poscosecha | Importa lecturas | Resultado de la importación |
| Jefe de sede | Todo lo anterior en su sede; usuarios operativos, cuentas y equipos; anula o corrige viajes con motivo | Tablero, exportación a Excel, historial de correcciones |
| Gerencia | Solo lectura | Tablero de cualquier sede y comparativo |
| Administrador | Usuarios de todas las sedes | Todo |

Los permisos se verifican en el servidor en cada consulta, no solo en la pantalla.

Ningún registro se borra para corregirlo. El jefe de sede anula o corrige un viaje desde la pantalla **Correcciones**, siempre con un motivo; el antes y el después quedan en la tabla `cambio`. Si el viaje anulado tenía una lectura de poscosecha, la lectura se vuelve a unir con el viaje correcto.

## Estructura

| Carpeta | Contenido |
| --- | --- |
| `web/` | App instalable (PWA) en React y TypeScript |
| `api/` | API en Node.js (Fastify) con SQL Server; en producción también publica la app |
| `shared/` | Contratos compartidos (operaciones, roles, indicadores) |
| `db/migrations/` | Esquema de la base, versionado |
| `db/demo/` | Datos **ficticios** para desarrollo |
| `scripts/` | Importador de matrices de distancias desde Excel y empaquetado para Azure |
| `infra/azure/` | Infraestructura en Azure (App Service + Azure SQL Database) |
| `docker-compose.yml` | SQL Server local, solo para desarrollo |
| `docs/` | [Despliegue](docs/despliegue.md) y [piloto e indicadores](docs/piloto.md) |

## Arquitectura

Un solo **web service en Azure App Service** (Linux, Node.js 22) publica la API y la app, con HTTPS administrado por Azure. Los datos están en **Azure SQL Database**, con copias de seguridad automáticas y restauración a un punto en el tiempo. La app entra a la base con su identidad administrada, sin contraseñas guardadas. Detalle en [despliegue](docs/despliegue.md).

## Desarrollo local

Requisitos: Node.js 22 y Docker (para SQL Server).

```bash
npm install
docker compose up -d     # SQL Server 2022 local
docker compose exec sqlserver /opt/mssql-tools18/bin/sqlcmd -C -U sa -P 'Desarrollo_Local_1!' -Q "CREATE DATABASE transporte_dev"
cp .env.example .env     # la API y los comandos de base leen este archivo
npm run db:demo          # migraciones + datos ficticios (PIN 1234)
npm run dev:api          # API en :3000
npm run dev:web          # app en :5173
```

Usuarios de demostración (PIN `1234`): `111` anotador, `110` jefe de Olas, `113` transportador, `101` gerencia, `100` administrador.

Pruebas:

```bash
# ¡Borra y recrea esa base! El nombre debe terminar en _test.
TEST_DATABASE_URL='Server=localhost,1433;Database=transporte_test;User Id=sa;Password=Desarrollo_Local_1!;Encrypt=true;TrustServerCertificate=true' npm test
python3 -m pytest scripts
```

## Datos de la empresa

Este repositorio no guarda datos reales: ni nombres, ni códigos de empleados, ni matrices de distancias, ni archivos de poscosecha. La carpeta `datos/` está excluida de git. Los maestros reales se cargan directamente en la base de Azure (ver [despliegue](docs/despliegue.md)).
