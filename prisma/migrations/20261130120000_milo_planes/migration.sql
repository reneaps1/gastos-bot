-- Planes del agente de Milo (src/miloPlanes.js).
--
-- Hasta ahora cada cambio que Milo proponia era una fila suelta de
-- milo_acciones con su propio par Confirmar/Cancelar, y el prompt lo limitaba
-- a 3 por turno. Una meta como "deja lista la Q40" son 10 o 15 cambios: nadie
-- toca 15 botones. Un plan junta las acciones de una misma meta y se aplica
-- EN ORDEN con un solo toque ("Confirmar todo").
--
-- Lo que no cambia: la IA solo deja filas pendientes; cada accion se sigue
-- ejecutando con miloAcciones.confirmar (misma huella, mismos estados, misma
-- API del dashboard). El plan solo las ordena y las reclama juntas.
--
-- `estado`: pendiente -> ejecutando -> ejecutado | parcial (una accion fallo;
-- el mismo boton reintenta desde ahi); o cancelado / desglosado (el usuario
-- pidio revisar una por una) / expirado / sin_cambios (candado de una
-- iniciativa que no encontro nada que proponer).
--
-- `clave` es el candado de la iniciativa (src/iniciativaMilo.js): UNIQUE, asi
-- que un cron atrasado no manda dos veces el mismo plan.
--
-- Aditiva. IF NOT EXISTS porque dos historias de migraciones (raiz y
-- dashboard/) corren contra la misma base.
CREATE TABLE IF NOT EXISTS "milo_planes" (
  "id" SERIAL NOT NULL,
  "chat_id" VARCHAR(40) NOT NULL,
  "user_id" INTEGER,
  "solicitante" VARCHAR(60),
  "autor" VARCHAR(40),
  "meta" TEXT NOT NULL,
  "notas" TEXT,
  "origen" VARCHAR(15) NOT NULL DEFAULT 'usuario',
  "clave" VARCHAR(60),
  "estado" VARCHAR(15) NOT NULL DEFAULT 'pendiente',
  "continuaciones" INTEGER NOT NULL DEFAULT 0,
  "resultado" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expira_en" TIMESTAMPTZ NOT NULL,
  "ejecutado_en" TIMESTAMPTZ,

  CONSTRAINT "milo_planes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "milo_planes_clave_key" ON "milo_planes" ("clave");

CREATE INDEX IF NOT EXISTS "idx_milo_planes_chat_estado"
  ON "milo_planes" ("chat_id", "estado");

ALTER TABLE "milo_acciones" ADD COLUMN IF NOT EXISTS "plan_id" INTEGER;
ALTER TABLE "milo_acciones" ADD COLUMN IF NOT EXISTS "orden" INTEGER;

CREATE INDEX IF NOT EXISTS "idx_milo_acciones_plan"
  ON "milo_acciones" ("plan_id", "orden");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'milo_acciones_plan_id_fkey'
  ) THEN
    ALTER TABLE "milo_acciones"
      ADD CONSTRAINT "milo_acciones_plan_id_fkey"
      FOREIGN KEY ("plan_id") REFERENCES "milo_planes"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
