-- De que cuenta salio cada movimiento (decision de Rene, 2026-12-15).
--
-- Hasta ahora un movimiento guardaba solo el metodo generico
-- (metodo_pago_id: Efectivo / Debito / Vales / Credito), y el bot anotaba
-- "Efectivo" cuando nadie decia nada. No habia forma de saber si un gasto
-- salio de BBVA o de Banamex, ni cuanto se lleva gastado por cuenta.
--
-- cuenta_id apunta al mismo catalogo `cuentas` que usan los cortes de
-- liquidez, para poder comparar lo gastado por cuenta contra cada corte.
--
-- NULL = no se sabe. Lo historico queda en NULL a proposito: no se inventa
-- una cuenta para movimientos viejos. Un gasto con tarjeta de credito NO
-- lleva cuenta: lleva credito_id, y la cuenta se afecta al pagar la tarjeta.
ALTER TABLE "transacciones" ADD COLUMN IF NOT EXISTS "cuenta_id" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transacciones_cuenta_id_fkey') THEN
    ALTER TABLE "transacciones"
      ADD CONSTRAINT "transacciones_cuenta_id_fkey"
      FOREIGN KEY ("cuenta_id") REFERENCES "cuentas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_tx_cuenta" ON "transacciones"("cuenta_id");
