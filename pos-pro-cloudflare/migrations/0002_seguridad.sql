-- Verificación en dos pasos (TOTP) para usuarios
ALTER TABLE usuarios ADD COLUMN totp_secreto TEXT;
ALTER TABLE usuarios ADD COLUMN totp_pendiente TEXT;
ALTER TABLE usuarios ADD COLUMN totp_ultimo INTEGER NOT NULL DEFAULT 0;
