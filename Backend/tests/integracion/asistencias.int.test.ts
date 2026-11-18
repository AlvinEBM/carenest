// =================================================================
// PRUEBAS DE INTEGRACIÓN — Admisión (asistencias) y suspensión de cuentas
// API real (Express) + MySQL real (BD carenest_test).
//
// Flujo: admisión marca asistencia o falta → al llegar al límite
// de faltas la cuenta se suspende → el paciente no puede ingresar
// ni reservar → pasado el plazo se desbloquea solo.
// Pacientes propios de este archivo: DNI 73xxxxxx.
// =================================================================
import request from 'supertest';
import { app, conectarBD, desconectarBD, token, sql, hoy, fechaLaborable, crearCitaDirecta } from '../helpers/app';
import { crearPaciente, CLAVE_PACIENTE } from '../helpers/pacientes';

let tAdmision: string;
const MEDICO = 5;          // Pedro Sánchez (Enfermería)
const FECHA = fechaLaborable(15);

const comoAdmision = (metodo: 'get' | 'put', url: string) =>
    request(app)[metodo](url).set('Authorization', `Bearer ${tAdmision}`);

const reservar = (tok: string, hora: string) =>
    request(app).post('/citas/reservar').set('Authorization', `Bearer ${tok}`)
        .send({ fecha: FECHA, hora, id_especialidad: 5, id_medico: MEDICO, motivo: 'Triaje' });

const login = (correo: string) => request(app).post('/auth/login').send({ correo, contrasena: CLAVE_PACIENTE });

beforeAll(async () => {
    await conectarBD();
    tAdmision = await token('admision@carenest.pe');
});
afterAll(desconectarBD);

// ------------------------------------------------------------------
describe('Citas del día', () => {
    test('PI-ASI-01 sin fecha usa la fecha de hoy', async () => {
        const r = await comoAdmision('get', '/admision/citas-hoy');
        expect(r.status).toBe(200);
        expect(r.body.fecha).toBe(hoy());
        expect(r.body.total).toBe(r.body.citas.length);
    });

    test('PI-ASI-02 con fecha muestra paciente, médico, especialidad y estado de pago', async () => {
        const p = await crearPaciente('Lidia', 'Campos Soto', '73000001', 'lidia.asi@gmail.com');
        const id = await crearCitaDirecta(p.id, MEDICO, FECHA, '08:00:00');
        const r = await comoAdmision('get', `/admision/citas-hoy?fecha=${FECHA}`);
        const fila = r.body.citas.find((c: any) => c.cita.id_cita === id);
        expect(fila).toMatchObject({
            paciente_nombres: 'Lidia', paciente_dni: '73000001', fecha: FECHA, hora: '08:00:00',
            id_medico: MEDICO, especialidad: 'Enfermeria', estado_pago: null,
        });
    });

    test('PI-ASI-03 el paciente no puede ver la agenda de admisión → 403', async () => {
        const tJuan = await token('juan@gmail.com');
        const r = await request(app).get('/admision/citas-hoy').set('Authorization', `Bearer ${tJuan}`);
        expect(r.status).toBe(403);
    });
});

// ------------------------------------------------------------------
describe('Marcar asistencia', () => {
    let idPaciente: number;
    beforeAll(async () => {
        idPaciente = (await crearPaciente('Marco', 'Huaman Diaz', '73000002', 'marco.asi@gmail.com')).id;
    });

    test('PI-ASI-04 ID no numérico → 400', async () => {
        expect((await comoAdmision('put', '/admision/cita/abc/asistio')).status).toBe(400);
        expect((await comoAdmision('put', '/admision/cita/abc/falta')).status).toBe(400);
    });

    test('PI-ASI-05 cita inexistente → 409', async () => {
        const r1 = await comoAdmision('put', '/admision/cita/999999/asistio');
        expect(r1.status).toBe(409);
        expect(r1.body.mensaje).toBe('La cita no existe');
        const r2 = await comoAdmision('put', '/admision/cita/999999/falta');
        expect(r2.body.mensaje).toBe('La cita no existe');
    });

    test('PI-ASI-06 marca asistencia → COMPLETADA; repetir → 409', async () => {
        const id = await crearCitaDirecta(idPaciente, MEDICO, hoy(), '13:00:00');
        const r = await comoAdmision('put', `/admision/cita/${id}/asistio`);
        expect(r.status).toBe(200);
        expect(r.body.nuevo_estado).toBe('COMPLETADA');
        const otra = await comoAdmision('put', `/admision/cita/${id}/asistio`);
        expect(otra.status).toBe(409);
        expect(otra.body.mensaje).toBe('La cita ya fue marcada como completada');
        const falta = await comoAdmision('put', `/admision/cita/${id}/falta`);
        expect(falta.body.mensaje).toBe('No se puede marcar inasistencia de una cita en estado COMPLETADA');
    });

    test('PI-ASI-07 cita cancelada no admite asistencia ni falta', async () => {
        const id = await crearCitaDirecta(idPaciente, MEDICO, hoy(), '13:30:00', 'CANCELADA');
        expect((await comoAdmision('put', `/admision/cita/${id}/asistio`)).body.mensaje)
            .toBe('No se puede marcar asistencia de una cita en estado CANCELADA');
        expect((await comoAdmision('put', `/admision/cita/${id}/falta`)).body.mensaje)
            .toBe('No se puede marcar inasistencia de una cita en estado CANCELADA');
    });
});

// ------------------------------------------------------------------
describe('Faltas y suspensión por inasistencias', () => {
    let pac: { id: number; token: string };
    const correo = 'rocio.asi@gmail.com';

    beforeAll(async () => {
        pac = await crearPaciente('Rocio', 'Flores Pinto', '73000003', correo);
    });

    test('PI-ASI-08 1.ª y 2.ª falta avisan cuántas quedan', async () => {
        const c1 = await crearCitaDirecta(pac.id, MEDICO, hoy(), '14:00:00');
        const r1 = await comoAdmision('put', `/admision/cita/${c1}/falta`);
        expect(r1.status).toBe(200);
        expect(r1.body).toMatchObject({ nuevo_estado: 'FALTA', inasistencias_totales: 1, limite_configurado: 3, cuenta_bloqueada: false });

        const repetir = await comoAdmision('put', `/admision/cita/${c1}/falta`);
        expect(repetir.body.mensaje).toBe('La cita ya fue marcada como inasistencia');
        expect((await comoAdmision('put', `/admision/cita/${c1}/asistio`)).body.mensaje)
            .toBe('No se puede marcar asistencia de una cita en estado FALTA');

        const c2 = await crearCitaDirecta(pac.id, MEDICO, hoy(), '14:30:00');
        await comoAdmision('put', `/admision/cita/${c2}/falta`);

        const mensajes = (await sql('SELECT mensaje FROM notificaciones WHERE id_usuario = ? ORDER BY id_notificacion', [pac.id]))
            .map((n: any) => n.mensaje);
        expect(mensajes).toEqual([
            'Registramos una inasistencia (1 de 3). Te quedan 2 faltas antes de que tu cuenta sea suspendida.',
            'Registramos una inasistencia (2 de 3). Te queda 1 falta antes de que tu cuenta sea suspendida.',
        ]);
    });

    test('PI-ASI-09 la 3.ª falta suspende la cuenta', async () => {
        const c3 = await crearCitaDirecta(pac.id, MEDICO, hoy(), '15:00:00');
        const r = await comoAdmision('put', `/admision/cita/${c3}/falta`);
        expect(r.body).toMatchObject({ inasistencias_totales: 3, cuenta_bloqueada: true });
        const [u] = await sql('SELECT cuenta_bloqueada FROM usuarios WHERE id_usuario = ?', [pac.id]);
        expect(Number(u.cuenta_bloqueada)).toBe(1);
    });

    test('PI-ASI-10 cuenta suspendida: no puede iniciar sesión (403/401) con los días restantes', async () => {
        const r = await login(correo);
        expect(r.status).not.toBe(200);
        expect(r.body.mensaje).toBe('Tu cuenta está suspendida por inasistencias. Podrás ingresar en 15 día(s).');
    });

    test('PI-ASI-11 cuenta suspendida: no puede reservar (token anterior)', async () => {
        const r = await reservar(pac.token, '09:00:00');
        expect(r.status).toBe(409);
        expect(r.body.mensaje).toBe('Tu cuenta está suspendida por inasistencias. Podrás reservar en 15 día(s).');
    });

    test('PI-ASI-12 suspensión sin fecha de bloqueo → mensajes genéricos', async () => {
        await sql('UPDATE usuarios SET fecha_bloqueo = NULL WHERE id_usuario = ?', [pac.id]);
        expect((await login(correo)).body.mensaje).toBe('Tu cuenta está suspendida. Contacta a admisión.');
        expect((await reservar(pac.token, '09:00:00')).body.mensaje).toBe('Tu cuenta está suspendida. No puedes reservar citas.');
    });

    test('PI-ASI-13 pasado el plazo, el login desbloquea la cuenta', async () => {
        await sql("UPDATE usuarios SET fecha_bloqueo = '2020-01-01' WHERE id_usuario = ?", [pac.id]);
        const r = await login(correo);
        expect(r.status).toBe(200);
        const [u] = await sql('SELECT cuenta_bloqueada FROM usuarios WHERE id_usuario = ?', [pac.id]);
        expect(Number(u.cuenta_bloqueada)).toBe(0);
    });

    test('PI-ASI-14 pasado el plazo, reservar también desbloquea la cuenta', async () => {
        await sql("UPDATE usuarios SET cuenta_bloqueada = 1, fecha_bloqueo = '2020-01-01' WHERE id_usuario = ?", [pac.id]);
        const r = await reservar(pac.token, '09:30:00');
        expect(r.status).toBe(201);
    });
});

// ------------------------------------------------------------------
describe('Suspensión por cancelaciones de último momento', () => {
    let pac: { id: number; token: string };
    const correo = 'irene.asi@gmail.com';
    const cancelar = (id: number) =>
        request(app).put(`/citas/${id}/cancelar`).set('Authorization', `Bearer ${pac.token}`);

    beforeAll(async () => {
        pac = await crearPaciente('Irene', 'Salas Mejia', '73000004', correo);
    });

    test('PI-ASI-15 cancelar con menos de 24 h cuenta como cancelación tardía (1 y 2 de 3)', async () => {
        const c1 = await crearCitaDirecta(pac.id, MEDICO, hoy(), '16:00:00');
        const r1 = await cancelar(c1);
        expect(r1.status).toBe(200);
        expect(r1.body).toMatchObject({ sancionada: true, cuentaBloqueada: false });
        expect(r1.body.mensaje).toBe('Cita cancelada. Ten en cuenta que cancelar con menos de 24h de anticipación cuenta como una cancelación tardía.');

        const c2 = await crearCitaDirecta(pac.id, MEDICO, hoy(), '16:30:00');
        await cancelar(c2);
        const mensajes = (await sql('SELECT mensaje FROM notificaciones WHERE id_usuario = ? ORDER BY id_notificacion', [pac.id]))
            .map((n: any) => n.mensaje);
        expect(mensajes).toEqual([
            'Registramos una cancelación de último momento (1 de 3). Te quedan 2 cancelaciones antes de que tu cuenta sea suspendida.',
            'Registramos una cancelación de último momento (2 de 3). Te queda 1 cancelación antes de que tu cuenta sea suspendida.',
        ]);
    });

    test('PI-ASI-16 la 3.ª cancelación tardía suspende la cuenta', async () => {
        const c3 = await crearCitaDirecta(pac.id, MEDICO, hoy(), '17:00:00');
        const r = await cancelar(c3);
        expect(r.body).toMatchObject({ sancionada: true, cuentaBloqueada: true });
        expect(r.body.mensaje).toBe('Cita cancelada. Has superado el límite de cancelaciones de último momento y tu cuenta ha sido suspendida.');
    });

    test('PI-ASI-17 el mensaje de suspensión indica que fue por cancelaciones', async () => {
        expect((await login(correo)).body.mensaje)
            .toBe('Tu cuenta está suspendida por cancelaciones de último momento. Podrás ingresar en 15 día(s).');
        expect((await reservar(pac.token, '10:00:00')).body.mensaje)
            .toBe('Tu cuenta está suspendida por cancelaciones de último momento. Podrás reservar en 15 día(s).');
    });

    test('PI-ASI-18 cancelar con más de 24 h de anticipación no sanciona', async () => {
        const otro = await crearPaciente('Hugo', 'Paredes Leon', '73000005', 'hugo.asi@gmail.com');
        const r1 = await reservar(otro.token, '10:30:00');
        expect(r1.status).toBe(201);
        const r2 = await request(app).put(`/citas/${r1.body.cita.id_cita}/cancelar`).set('Authorization', `Bearer ${otro.token}`);
        expect(r2.body).toMatchObject({ mensaje: 'Cita cancelada correctamente', sancionada: false, cuentaBloqueada: false });
    });
});
