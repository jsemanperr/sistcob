-- POS Pro 3.0: gastos del negocio (renta, luz, sueldos...) para calcular la utilidad neta.
CREATE TABLE IF NOT EXISTS gastos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha TEXT NOT NULL DEFAULT (datetime('now')),
  categoria TEXT NOT NULL,
  concepto TEXT NOT NULL,
  monto REAL NOT NULL CHECK (monto > 0),
  metodo TEXT NOT NULL DEFAULT 'efectivo' CHECK (metodo IN ('efectivo','tarjeta','transferencia','otro')),
  de_caja INTEGER NOT NULL DEFAULT 0,
  turno_id INTEGER REFERENCES turnos(id),
  usuario_id INTEGER REFERENCES usuarios(id),
  notas TEXT,
  origen TEXT NOT NULL DEFAULT 'pos',
  cancelado INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_gastos_fecha ON gastos(fecha);
