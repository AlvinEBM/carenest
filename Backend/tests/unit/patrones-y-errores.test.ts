// =================================================================
// PRUEBAS UNITARIAS — Patrones de diseño y manejo de errores
//   - Factory  : CitaFactory (reserva, cancelada, para dependiente)
//   - Prototype: Horario.clone()
//   - Conflicto de horario al crear (ER_DUP_ENTRY → error de negocio 409)
//   - errorHandler global (JSON inválido, payload grande, error inesperado)
// No necesitan MySQL: se usan dobles de prueba.
// =================================================================
import { CitaFactory } from '../../src/modules/citas/domain/factories/cita.factory';
import { Horario } from '../../src/modules/citas/domain/entities/horario.entity';
import { HorarioRepository } from '../../src/modules/citas/infrastructure/repositories/horario.repository';
import { errorHandler } from '../../src/shared/middlewares/error.handler';

describe('CitaFactory (patrón Factory)', () => {
    test('CP-PAT-01 crearReserva: estado RESERVADA y opcionales en null', () => {
        const c = CitaFactory.crearReserva(7, { id_horario: 3, id_especialidad: 1 } as any);
        expect(c).toMatchObject({ id_cita: 0, id_usuario: 7, id_horario: 3, id_dependiente: null, motivo: null, notas: null, estado: 'RESERVADA' });
        expect(c.fecha_registro).toBeInstanceOf(Date);
    });

    test('CP-PAT-02 crearCancelada: estado CANCELADA con su nota', () => {
        const c = CitaFactory.crearCancelada(7, 3, 'Duplicada');
        expect(c).toMatchObject({ id_usuario: 7, id_horario: 3, motivo: 'Duplicada', estado: 'CANCELADA', notas: 'Cancelada al momento de su creación' });
    });

    test('CP-PAT-03 crearParaDependiente: obliga a indicar el menor', () => {
        const c = CitaFactory.crearParaDependiente(7, 12, { id_horario: 3, id_especialidad: 2, motivo: 'Control' } as any);
        expect(c).toMatchObject({ id_usuario: 7, id_dependiente: 12, motivo: 'Control', notas: null, estado: 'RESERVADA' });
        const conNotas = CitaFactory.crearParaDependiente(7, 12, { id_horario: 3, id_especialidad: 2, motivo: 'Control', notas: 'Fiebre' } as any);
        expect(conNotas.notas).toBe('Fiebre');
    });
});

describe('Horario.clone (patrón Prototype)', () => {
    test('CP-PAT-04 el clon copia los valores, nace con id 0 y es otra referencia', () => {
        const original = new Horario(15, 2, '2026-12-01', '09:00:00', 'PRESENCIAL', true);
        const copia = original.clone();
        expect(copia).not.toBe(original);
        expect(copia).toEqual(new Horario(0, 2, '2026-12-01', '09:00:00', 'PRESENCIAL', true));
        copia.disponible = false;
        expect(original.disponible).toBe(true);
    });
});

describe('HorarioRepository.crearHorario (conflicto de reserva simultánea)', () => {
    const conSave = (save: () => Promise<unknown>) => {
        const repo = new HorarioRepository();
        (repo as any).repo = { create: (x: object) => x, save };
        return repo;
    };

    test('CP-PAT-05 devuelve el id del horario creado', async () => {
        const repo = conSave(async () => ({ id_horario: 44 }));
        await expect(repo.crearHorario(1, '2026-12-01', '09:00:00')).resolves.toBe(44);
    });

    test.each([
        [{ code: 'ER_DUP_ENTRY' }],
        [{ errno: 1062 }],
    ])('CP-PAT-06 clave duplicada %o → error de negocio 409', async (errorBD) => {
        const repo = conSave(async () => { throw errorBD; });
        await expect(repo.crearHorario(1, '2026-12-01', '09:00:00')).rejects.toMatchObject({
            message: 'Ese horario ya fue reservado, selecciona otro.', status: 409, esConflictoHorario: true,
        });
    });

    test('CP-PAT-07 cualquier otro error de BD se propaga sin cambios', async () => {
        const otro = new Error('Conexión perdida');
        const repo = conSave(async () => { throw otro; });
        await expect(repo.crearHorario(1, '2026-12-01', '09:00:00')).rejects.toBe(otro);
    });
});

describe('errorHandler global', () => {
    const respuesta = (headersSent = false) => {
        const res: any = { headersSent };
        res.status = jest.fn(() => res);
        res.json = jest.fn(() => res);
        return res;
    };
    beforeAll(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
    afterAll(() => jest.restoreAllMocks());

    test.each([
        ['entity.parse.failed', 400, 'El cuerpo de la solicitud no es un JSON válido'],
        ['entity.too.large', 413, 'La solicitud es demasiado grande'],
    ])('CP-ERR-01 error conocido %s → %i con mensaje claro', (type, status, mensaje) => {
        const res = respuesta();
        errorHandler({ type }, {} as any, res, jest.fn());
        expect(res.status).toHaveBeenCalledWith(status);
        expect(res.json).toHaveBeenCalledWith({ ok: false, mensaje });
    });

    test('CP-ERR-02 error inesperado → 500 sin detalles internos', () => {
        const res = respuesta();
        errorHandler(new Error('SELECT * FROM usuarios falló'), {} as any, res, jest.fn());
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({ ok: false, mensaje: 'Ocurrió un error inesperado. Intenta nuevamente.' });
    });

    test('CP-ERR-03 respeta el status propio del error', () => {
        const res = respuesta();
        errorHandler({ status: 409 }, {} as any, res, jest.fn());
        expect(res.status).toHaveBeenCalledWith(409);
    });

    test('CP-ERR-04 si la respuesta ya se envió, delega a Express', () => {
        const res = respuesta(true);
        const next = jest.fn();
        const err = new Error('tarde');
        errorHandler(err, {} as any, res, next);
        expect(next).toHaveBeenCalledWith(err);
        expect(res.status).not.toHaveBeenCalled();
    });
});
