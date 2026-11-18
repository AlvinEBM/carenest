// =================================================================
// CAPA: Domain / Repositories
// Contrato del repositorio de horarios.
// =================================================================
import { Horario } from '../entities/horario.entity';

export interface IHorarioRepository {
    findById(id: number): Promise<Horario | null>;

    findByMedicoFechaHora(idMedico: number, fecha: string, hora: string): Promise<{
        id_horario: number;
        disponible: boolean;
    } | null>;

    crearHorario(idMedico: number, fecha: string, hora: string): Promise<number>;

    /** Vuelve a ocupar un horario liberado. Devuelve false si otro paciente lo tomó antes. */
    ocuparSiDisponible(id: number): Promise<boolean>;
}