-- =================================================================
-- CareNest · Limpieza de pagos duplicados (defecto D-19)
-- Ejecutar UNA sola vez en la BD de desarrollo, después de copiar
-- el código corregido. Antes del cambio, cada clic en «Pagar»
-- creaba una fila nueva en la tabla pagos.
-- =================================================================
USE calidadcitasmedicassangenaro;

-- Ver qué citas tienen más de un registro de pago
SELECT id_cita, COUNT(*) AS registros, GROUP_CONCAT(estado ORDER BY id_pago) AS estados
  FROM pagos GROUP BY id_cita HAVING COUNT(*) > 1;

-- 1) Citas ya pagadas: borrar los intentos que quedaron sin pagar
DELETE p FROM pagos p
  JOIN pagos a ON a.id_cita = p.id_cita AND a.estado = 'APROBADO'
 WHERE p.estado IN ('PENDIENTE', 'RECHAZADO', 'CANCELADO');

-- 2) Citas sin pagar: dejar solo el intento más reciente
SET SQL_SAFE_UPDATES = 0;
DELETE p FROM pagos p
  JOIN pagos q ON q.id_cita = p.id_cita AND q.id_pago > p.id_pago
 WHERE p.estado IN ('PENDIENTE', 'RECHAZADO', 'CANCELADO')
   AND q.estado IN ('PENDIENTE', 'RECHAZADO', 'CANCELADO');
SET SQL_SAFE_UPDATES = 1;
-- Comprobación: no debe devolver filas
SELECT id_cita, COUNT(*) FROM pagos GROUP BY id_cita HAVING COUNT(*) > 1;

USE calidadcitasmedicassangenaro;

SELECT p.id_pago, p.id_cita, p.estado AS estado_pago, c.estado AS estado_cita,
       h.fecha, h.hora
  FROM pagos p
  JOIN citas c    ON c.id_cita = p.id_cita
  JOIN horarios h ON h.id_horario = c.id_horario
 ORDER BY p.id_pago;
 
 USE calidadcitasmedicassangenaro;

SET SQL_SAFE_UPDATES = 0;

DELETE p FROM pagos p
  JOIN pagos a ON a.id_cita = p.id_cita AND a.estado = 'APROBADO'
 WHERE p.estado IN ('PENDIENTE', 'RECHAZADO', 'CANCELADO');

SET SQL_SAFE_UPDATES = 1;

SELECT id_pago, id_cita, estado FROM pagos ORDER BY id_pago;