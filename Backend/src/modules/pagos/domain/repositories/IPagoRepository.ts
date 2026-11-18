// =================================================================
// CAPA: Domain / Repositories
// CONTRATO de persistencia del módulo Pagos.
// =================================================================
import { EstadoPago, Pago } from '../entities/pago.entity';

export interface CitaParaPago {
    id_cita: number;
    id_usuario: number;
    estado: string;
    especialidad: string;
    precio: number;
    fecha: string;
    hora: string;
    correo: string | null;
}

export interface ResultadoPago {
    estado: EstadoPago;
    payment_id: string | null;
    metodo: string | null;
    detalle_estado: string | null;
}

export interface IPagoRepository {
    obtenerCitaParaPago(idCita: number): Promise<CitaParaPago | null>;
    existePagoAprobado(idCita: number): Promise<boolean>;
    crear(pago: Pago): Promise<Pago>;
    /**
     * Último intento de pago de la cita que NO terminó aprobado
     * (PENDIENTE, RECHAZADO o CANCELADO). Se reutiliza al volver a
     * pulsar «Pagar» para que cada cita tenga un solo registro de pago.
     */
    obtenerIntentoAbierto(idCita: number): Promise<Pago | null>;
    /** Deja el intento otra vez en PENDIENTE, con el precio actual y sin datos del intento anterior. */
    reabrirIntento(idPago: number, monto: number): Promise<void>;
    asignarPreferencia(idPago: number, preferenceId: string): Promise<void>;
    obtenerPorId(idPago: number): Promise<Pago | null>;
    /**
     * Guarda el resultado y, si quedó APROBADO, pasa la cita
     * de RESERVADA a CONFIRMADA. Todo en una transacción.
     */
    aplicarResultado(idPago: number, resultado: ResultadoPago): Promise<void>;
    listarPorUsuario(idUsuario: number): Promise<Pago[]>;
    listarTodos(): Promise<any[]>;
}
