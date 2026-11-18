// =================================================================
// PRUEBAS DE INTEGRACIÓN — Consultas del paciente, reserva, familiares,
// buzón de notificaciones y cierre de sesión.
// API real (Express) + MySQL real (BD carenest_test).
// Pacientes propios de este archivo: DNI 74xxxxxx.
// =================================================================
import request from 'supertest';
import { app, conectarBD, desconectarBD, sql, fechaLaborable } from '../helpers/app';
import { crearPaciente } from '../helpers/pacientes';

const FECHA = fechaLaborable(16);
let ana: { id: number; token: string };
let beto: { id: number; token: string };

const como = (tok: string) => ({
    get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${tok}`),
    post: (url: string, body: object = {}) => request(app).post(url).set('Authorization', `Bearer ${tok}`).send(body),
    put: (url: string, body: object = {}) => request(app).put(url).set('Authorization', `Bearer ${tok}`).send(body),
});

const reservar = (tok: string, datos: Record<string, unknown>) =>
    como(tok).post('/citas/reservar', { fecha: FECHA, id_especialidad: 3, id_medico: 3, motivo: 'Consulta', ...datos });

/** El próximo domingo (día no laborable), en formato YYYY-MM-DD. */
function proximoDomingo(): string {
    const d = new Date();
    d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

beforeAll(async () => {
    await conectarBD();
    ana = await crearPaciente('Ana', 'Mendez Rojas', '74000001', 'ana.consultas@gmail.com');
    beto = await crearPaciente('Beto', 'Chavez Luna', '74000002', 'beto.consultas@gmail.com');
});
afterAll(desconectarBD);

// ------------------------------------------------------------------
describe('Catálogo: especialidades, médicos, horarios y calendario', () => {
    test('PI-CON-01 especialidades activas', async () => {
        const r = await como(ana.token).get('/citas/especialidades');
        expect(r.status).toBe(200);
        expect(r.body.especialidades.map((e: any) => e.nombre)).toEqual(expect.arrayContaining(['Medicina General', 'Pediatria']));
    });

    test('PI-CON-02 médicos de una especialidad; sin especialidad → 400', async () => {
        const r = await como(ana.token).get('/citas/medicos?especialidad=3');
        expect(r.status).toBe(200);
        expect(r.body.medicos[0]).toMatchObject({ id_medico: 3, nombres: 'Lucia', apellidos: 'Ramirez' });
        const sin = await como(ana.token).get('/citas/medicos');
        expect(sin.status).toBe(400);
        expect(sin.body.mensaje).toBe('Debe enviar especialidad');
    });

    test('PI-CON-03 horarios de un día: 18 turnos, sin el refrigerio', async () => {
        const r = await como(ana.token).get(`/citas/horarios?fecha=${FECHA}&medico=3`);
        expect(r.status).toBe(200);
        expect(r.body.medico).toMatchObject({ id_medico: 3 });
        const horas = r.body.horarios.map((h: any) => h.hora);
        expect(horas).toHaveLength(18);
        expect(horas).not.toContain('12:00:00');
    });

    test.each([
        ['', 'Debe enviar fecha y médico'],
        ['fecha=2020-01-06&medico=3', 'No se puede reservar en fechas pasadas'],
        [`fecha=${FECHA}&medico=99999`, 'El médico no existe'],
    ])('PI-CON-04 horarios con datos inválidos (%s) → 400', async (query, mensaje) => {
        const r = await como(ana.token).get(`/citas/horarios?${query}`);
        expect(r.status).toBe(400);
        expect(r.body.mensaje).toBe(mensaje);
    });

    test('PI-CON-05 calendario del mes: un registro por día; domingo no reservable', async () => {
        const [anio, mes] = FECHA.split('-').map(Number);
        const r = await como(ana.token).get(`/citas/calendario?anio=${anio}&mes=${mes}&medico=3`);
        expect(r.status).toBe(200);
        expect(r.body.dias).toHaveLength(new Date(anio, mes, 0).getDate());
        const dia = r.body.dias.find((d: any) => d.fecha === FECHA);
        expect(dia).toMatchObject({ total: 18, reservable: true });
        const domingo = r.body.dias.find((d: any) => new Date(d.fecha + 'T00:00:00').getDay() === 0);
        expect(domingo).toMatchObject({ reservable: false, total: 0 });
    });

    test('PI-CON-06 calendario sin parámetros → 400; médico inexistente → ok false', async () => {
        expect((await como(ana.token).get('/citas/calendario?anio=2026')).status).toBe(400);
        const r = await como(ana.token).get('/citas/calendario?anio=2026&mes=12&medico=99999');
        expect(r.body).toEqual({ ok: false, dias: [] });
    });

    test('PI-CON-07 médico o especialidad cerrados en una fecha no muestran horarios', async () => {
        // Médico que deja de atender desde FECHA
        const m = await sql('INSERT INTO medicos (nombres, apellidos, id_especialidad, fecha_inhabilitacion) VALUES (?, ?, 3, ?)',
            ['Diego', 'Cerrado', FECHA]);
        const r1 = await como(ana.token).get(`/citas/horarios?fecha=${FECHA}&medico=${m.insertId}`);
        expect(r1.body.mensaje).toBe('El médico no atiende en esa fecha');

        // Especialidad inactiva con un médico activo
        const e = await sql("INSERT INTO especialidades (nombre, estado, precio) VALUES ('Cerrada Prueba', 'INACTIVA', 20)");
        const m2 = await sql('INSERT INTO medicos (nombres, apellidos, id_especialidad) VALUES (?, ?, ?)', ['Elsa', 'Abierta', e.insertId]);
        const r2 = await como(ana.token).get(`/citas/horarios?fecha=${FECHA}&medico=${m2.insertId}`);
        expect(r2.body.mensaje).toBe('La especialidad no atiende en esa fecha');

        // En el calendario esos días aparecen como no reservables
        const [anio, mes] = FECHA.split('-').map(Number);
        const cal = await como(ana.token).get(`/citas/calendario?anio=${anio}&mes=${mes}&medico=${m2.insertId}`);
        expect(cal.body.dias.every((d: any) => d.reservable === false)).toBe(true);
    });
});

// ------------------------------------------------------------------
describe('Familiares (menores a cargo)', () => {
    const hijo = { nombres: 'Luis', apellidos: 'Mendez Paz', dni: '74000011', parentesco: 'Madre', fecha_nacimiento: '2018-05-20' };

    test('PI-CON-08 registra un familiar → 201 y aparece en la lista', async () => {
        const r = await como(ana.token).post('/usuarios/familiares', hijo);
        expect(r.status).toBe(201);
        const l = await como(ana.token).get('/usuarios/familiares');
        expect(l.body.familiares).toEqual([
            { id_familiar: r.body.id_familiar, nombres: 'Luis', apellidos: 'Mendez Paz', dni: '74000011', fecha_nacimiento: '2018-05-20', parentesco: 'Madre' },
        ]);
    });

    test('PI-CON-08b la fecha de nacimiento del paciente se guarda sin desfase (D-18)', async () => {
        await request(app).post('/auth/register').send({
            nombres: 'Carla', apellidos: 'Ponce Rey', dni: '74000003', telefono: '974000003',
            correo: 'carla.consultas@gmail.com', contrasena: 'Clinica2026', genero: 'Femenino', fecha_nacimiento: '1990-01-01',
        });
        const [u] = await sql("SELECT DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS f FROM usuarios WHERE dni = '74000003'");
        expect(u.f).toBe('1990-01-01');
    });

    test('PI-CON-09 DNI ya registrado → 400', async () => {
        const r = await como(ana.token).post('/usuarios/familiares', hijo);
        expect(r.status).toBe(400);
        expect(r.body.mensaje).toBe('Ya existe una persona registrada con ese DNI');
    });

    test('PI-CON-10 parentesco inválido → 400 por validación', async () => {
        const r = await como(ana.token).post('/usuarios/familiares', { ...hijo, dni: '74000012', parentesco: 'Vecino' });
        expect(r.status).toBe(400);
    });

    test('PI-CON-11 familiar sin fecha de nacimiento', async () => {
        const r = await como(beto.token).post('/usuarios/familiares',
            { nombres: 'Rita', apellidos: 'Chavez Gil', dni: '74000013', parentesco: 'Padre' });
        expect(r.status).toBe(201);
        const l = await como(beto.token).get('/usuarios/familiares');
        expect(l.body.familiares[0].fecha_nacimiento).toBeNull();
    });
});

// ------------------------------------------------------------------
describe('Reservar: reglas de negocio', () => {
    test('PI-CON-12 fecha pasada o domingo → 409', async () => {
        expect((await reservar(ana.token, { fecha: '2020-01-06', hora: '09:00:00' })).body.mensaje)
            .toBe('No se puede reservar en fechas pasadas');
        expect((await reservar(ana.token, { fecha: proximoDomingo(), hora: '09:00:00' })).body.mensaje)
            .toBe('Ese día no hay atención (no laborable)');
    });

    test('PI-CON-13 especialidad inexistente → 409', async () => {
        const r = await reservar(ana.token, { hora: '09:00:00', id_especialidad: 999 });
        expect(r.status).toBe(409);
        expect(r.body.mensaje).toBe('La especialidad no existe');
    });

    test('PI-CON-14 médico de otra especialidad → 409', async () => {
        const r = await reservar(ana.token, { hora: '09:00:00', id_medico: 1 });
        expect(r.body.mensaje).toBe('El médico seleccionado no pertenece a esa especialidad o no está disponible');
    });

    test('PI-CON-15 hora fuera de los turnos → 409', async () => {
        const r = await reservar(ana.token, { hora: '09:15:00' });
        expect(r.body.mensaje).toBe('La hora seleccionada no es un horario válido');
    });

    test('PI-CON-16 médico que no atiende ese día → 409', async () => {
        const [m] = await sql("SELECT id_medico FROM medicos WHERE apellidos = 'Cerrado'");
        const r = await reservar(ana.token, { hora: '09:00:00', id_medico: Number(m.id_medico) });
        expect(r.body.mensaje).toBe('El médico no atiende en esa fecha');
    });

    test('PI-CON-17 reserva válida → 201; misma hora con otro médico → 409', async () => {
        const r = await reservar(ana.token, { hora: '09:00:00', notas: 'Primera vez' });
        expect(r.status).toBe(201);
        const otra = await reservar(ana.token, { hora: '09:00:00', id_especialidad: 1, id_medico: 1 });
        expect(otra.body.mensaje).toBe('Ya tienes una cita reservada a esa misma hora');
    });

    test('PI-CON-18 Pediatría exige un menor propio', async () => {
        const base = { hora: '10:00:00', id_especialidad: 2, id_medico: 2 };
        expect((await reservar(ana.token, base)).body.mensaje).toBe('Esta especialidad requiere registrar los datos del menor');

        const [ajeno] = await sql("SELECT id_usuario FROM usuarios WHERE dni = '74000013'"); // familiar de Beto
        expect((await reservar(ana.token, { ...base, id_dependiente: Number(ajeno.id_usuario) })).body.mensaje)
            .toBe('El familiar seleccionado no es válido');

        const [propio] = await sql("SELECT id_usuario FROM usuarios WHERE dni = '74000011'");
        const ok = await reservar(ana.token, { ...base, id_dependiente: Number(propio.id_usuario) });
        expect(ok.status).toBe(201);
        expect(ok.body.cita.id_dependiente).toBe(Number(propio.id_usuario));
    });

    test('PI-CON-19 en especialidades de adultos se ignora el menor enviado', async () => {
        const [propio] = await sql("SELECT id_usuario FROM usuarios WHERE dni = '74000011'");
        const r = await reservar(ana.token, { hora: '11:00:00', id_dependiente: Number(propio.id_usuario) });
        expect(r.status).toBe(201);
        expect(r.body.cita.id_dependiente ?? null).toBeNull();
    });
});

// ------------------------------------------------------------------
describe('Mis citas, contadores y cancelación', () => {
    test('PI-CON-20 mis citas incluye la del menor y los contadores cuadran', async () => {
        const r = await como(ana.token).get('/citas/mis-citas');
        expect(r.status).toBe(200);
        expect(r.body.citas.length).toBe(3);
        const c = await como(ana.token).get('/citas/contadores');
        expect(c.status).toBe(200);
        expect(c.body.contadores).toBeDefined();
    });

    test('PI-CON-21 cancelar: ID inválido, inexistente, ajena y ya cancelada', async () => {
        expect((await como(ana.token).put('/citas/abc/cancelar')).status).toBe(400);
        expect((await como(ana.token).put('/citas/999999/cancelar')).body.mensaje).toBe('La cita no existe');

        const deAna = (await reservar(ana.token, { hora: '15:00:00' })).body.cita.id_cita;
        expect((await como(beto.token).put(`/citas/${deAna}/cancelar`)).body.mensaje)
            .toBe('No puedes cancelar una cita que no es tuya');
        await como(ana.token).put(`/citas/${deAna}/cancelar`);
        const otra = await como(ana.token).put(`/citas/${deAna}/cancelar`);
        expect(otra.status).toBe(400);
        expect(otra.body.mensaje).toBe('No se puede cancelar una cita en estado CANCELADA');
    });

    test('PI-CON-22 reprogramar: ID inválido → 400, cita inexistente → 404', async () => {
        const body = { fecha: FECHA, hora: '16:00:00' };
        expect((await como(ana.token).put('/citas/abc/reprogramar', body)).status).toBe(400);
        const r = await como(ana.token).put('/citas/999999/reprogramar', body);
        expect(r.status).toBe(404);
        expect(r.body.mensaje).toBe('La cita no existe');
    });
});

// ------------------------------------------------------------------
describe('Buzón de notificaciones', () => {
    let idNotif: number;
    beforeAll(async () => {
        const ins = await sql(
            "INSERT INTO notificaciones (id_usuario, tipo, mensaje, enviado, leida, fecha_programada) VALUES (?, 'RECORDATORIO', 'Aviso de prueba', 1, 0, NOW())",
            [ana.id]);
        idNotif = Number(ins.insertId);
    });

    test('PI-CON-23 el buzón muestra el total y las no leídas', async () => {
        const r = await como(ana.token).get('/notificaciones/buzon');
        expect(r.status).toBe(200);
        expect(r.body.no_leidas).toBeGreaterThanOrEqual(1);
        expect(r.body.notificaciones.map((n: any) => n.mensaje)).toContain('Aviso de prueba');
    });

    test('PI-CON-24 marcar como leída → 200 y baja el contador', async () => {
        const antes = (await como(ana.token).get('/notificaciones/buzon')).body.no_leidas;
        const r = await como(ana.token).put(`/notificaciones/${idNotif}/leida`);
        expect(r.status).toBe(200);
        expect(r.body.id_notificacion).toBe(idNotif);
        expect((await como(ana.token).get('/notificaciones/buzon')).body.no_leidas).toBe(antes - 1);
    });

    test('PI-CON-25 notificación ajena → 404; ID inválido → 400', async () => {
        const r = await como(beto.token).put(`/notificaciones/${idNotif}/leida`);
        expect(r.status).toBe(404);
        expect(r.body.mensaje).toBe('No se encontró la notificación o no te pertenece');
        expect((await como(beto.token).put('/notificaciones/abc/leida')).status).toBe(400);
    });
});

// ------------------------------------------------------------------
describe('Cerrar sesión', () => {
    test('PI-CON-26 POST /auth/logout con sesión → 200', async () => {
        const r = await como(ana.token).post('/auth/logout');
        expect(r.status).toBe(200);
        expect(r.body.mensaje).toBe('Sesión cerrada correctamente');
    });
});
