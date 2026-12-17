-- Correcciones con historial: el jefe de sede anula o corrige viajes y gestiona los equipos (garruchas, tractores).
-- Ningún cambio borra la huella: cada uno queda en la tabla cambio con el antes, el después, quién y por qué.

CREATE TABLE cambio (
  id           INT IDENTITY PRIMARY KEY,
  sede_id      NVARCHAR(2) NOT NULL REFERENCES sede(id),
  tabla        NVARCHAR(30) NOT NULL CHECK (tabla IN ('viaje', 'recurso')),
  registro_id  NVARCHAR(40) NOT NULL,                 -- id del viaje (UUID) o del recurso
  accion       NVARCHAR(20) NOT NULL CHECK (accion IN ('anular', 'restaurar', 'corregir', 'crear', 'editar')),
  antes        NVARCHAR(MAX) NULL CHECK (antes IS NULL OR ISJSON(antes) = 1),
  despues      NVARCHAR(MAX) NULL CHECK (despues IS NULL OR ISJSON(despues) = 1),
  motivo       NVARCHAR(300) NULL,
  usuario_id   INT NOT NULL REFERENCES usuario(id),
  en           DATETIMEOFFSET(3) NOT NULL DEFAULT SYSDATETIMEOFFSET()
);
CREATE INDEX cambio_registro ON cambio (tabla, registro_id, en);
CREATE INDEX cambio_sede_fecha ON cambio (sede_id, en);
