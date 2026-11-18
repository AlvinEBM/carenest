// =================================================================
// PRUEBAS DE INTEGRACIÓN — Módulo Administración
// API real (Express) + MySQL real (BD carenest_test).
//
// Cubre: especialidades, sanciones, cancelaciones, cuentas de
// admisión, médicos, cancelación masiva, reportes y la revisión
// diaria de disponibilidad (programar inhabilitar / habilitar).
//
// Para no afectar a los otros archivos de pruebas, todo lo que se
// inhabilita o cancela se hace sobre especialidades y médicos
// creados aquí mismo (DNI 72xxxxxx).
// =================================================================
import request from 'supertest';
import { app, conectarBD, desconectarBD, token, sql, fechaLaborable, hoy, crearCitaDirecta } from '../helpers/app';
import { crearPaciente, crearMedico } from '../helpers/pacientes';

let tAdmin: string;
let tPaciente: string;
let idPaciente: number;

const conAdmin = (r: request.Test) => r.set('Authorization', `Bearer ${tAdmin}`);
const get  = (url: string) => conAdmin(request(app).get(url));
const post = (url: string, body: object = {}) => conAdmin(request(app).post(url)).send(body);
const put  = (url: string, body: object = {}) => conAdmin(request(app).put(url)).send(body);

const estadoCita = async (id: number) => (await sql('SELECT estado FROM citas WHERE id_cita = ?', [id]))[0].estado;

beforeAll(async () => {
    await conectarBD();
    tAdmin = await token('admin@carenest.pe');
    const p = await crearPaciente('Sofía', 'Ramos Vega', '72000001', 'sofia.admin@gmail.com');
    tPaciente = p.token;
    idPaciente = p.id;
});
afterAll(desconectarBD);

// ------------------------------------------------------------------
describe('Especialidades', () => {
    test('PI-ADM-01 lista todas las especialidades con su precio', async () => {
        const r = await get('/admin/especialidades');
        expect(r.status).toBe(200);
        expect(r.body.total).toBeGreaterThanOrEqual(5);
        expect(r.body.especialidades[0]).toMatchObject({ id_especialidad: 1, nombre: 'Medicina General', estado: 'ACTIVA' });
    });

    test('PI-ADM-02 crea una especialidad con todos sus datos → 201', async () => {
        const r = await post('/admin/especialidad', {
            nombre: 'Cardiologia Prueba', descripcion: 'Corazón', requiere_datos_menor: false, precio: 55,
        });
        expect(r.status).toBe(201);
        const [e] = await sql('SELECT precio, descripcion FROM especialidades WHERE id_especialidad = ?', [r.body.id]);
        expect(Number(e.precio)).toBe(55);
    });

    test('PI-ADM-03 sin datos opcionales usa descripción vacía y precio S/ 30', async () => {
        const r = await post('/admin/especialidad', { nombre: 'Nutricion Prueba' });
        expect(r.status).toBe(201);
        const [e] = await sql('SELECT precio, descripcion, requiere_datos_menor FROM especialidades WHERE id_especialidad = ?', [r.body.id]);
        expect(e).toMatchObject({ descripcion: '' });
        expect(Number(e.precio)).toBe(30);
        expect(Number(e.requiere_datos_menor)).toBe(0);
    });

    test('PI-ADM-04 nombre repetido → 409', async () => {
        const r = await post('/admin/especialidad', { nombre: 'Cardiologia Prueba' });
        expect(r.status).toBe(409);
        expect(r.body.mensaje).toBe('Ya existe una especialidad con ese nombre');
    });

    test('PI-ADM-05 inhabilitar con "desde" posterior a "hasta" → 400', async () => {
        const r = await put('/admin/especialidad/inhabilitar', {
            id_especialidad: 1, desde: '2030-01-10', hasta: '2030-01-05', motivo: 'Mantenimiento',
        });
        expect(r.status).toBe(400);
        expect(r.body.mensaje).toBe('La fecha desde no puede ser posterior a la fecha hasta');
    });

    test('PI-ADM-06 inhabilitar un rango → INACTIVA y una fecha bloqueada por día', async () => {
        const { body } = await post('/admin/especialidad', { nombre: 'Traumatologia Prueba' });
        const r = await put('/admin/especialidad/inhabilitar', {
            id_especialidad: body.id, desde: '2030-02-01', hasta: '2030-02-03', motivo: 'Remodelación',
        });
        expect(r.status).toBe(200);
        const [e] = await sql('SELECT estado FROM especialidades WHERE id_especialidad = ?', [body.id]);
        expect(e.estado).toBe('INACTIVA');
        const [c] = await sql('SELECT COUNT(*) AS n FROM fechas_bloqueadas WHERE id_especialidad = ?', [body.id]);
        expect(Number(c.n)).toBe(3);
    });

    test('PI-ADM-07 precio con ID no numérico → 400 y especialidad inexistente → 404', async () => {
        const r1 = await put('/admin/especialidad/abc/precio', { precio: 40 });
        expect(r1.status).toBe(400);
        expect(r1.body.mensaje).toBe('ID de especialidad inválido');
        const r2 = await put('/admin/especialidad/99999/precio', { precio: 40 });
        expect(r2.status).toBe(404);
        expect(r2.body.mensaje).toBe('La especialidad no existe');
    });
});

// ------------------------------------------------------------------
describe('Sanciones y cancelaciones (configuración)', () => {
    test('PI-ADM-08 lee la configuración de sanciones', async () => {
        const r = await get('/admin/sanciones');
        expect(r.status).toBe(200);
        expect(r.body.configuracion).toEqual({ limite_inasistencias: 3, dias_suspension: 15 });
    });

    test('PI-ADM-09 guarda la configuración de sanciones (mismos valores por defecto)', async () => {
        const r = await put('/admin/sanciones', { limite_inasistencias: 3, dias_suspension: 15 });
        expect(r.status).toBe(200);
        expect(r.body.mensaje).toBe('Configuración de sanciones actualizada');
    });

    test('PI-ADM-10 límite de inasistencias fuera de rango → 400', async () => {
        const r = await put('/admin/sanciones', { limite_inasistencias: 1, dias_suspension: 15 });
        expect(r.status).toBe(400);
    });

    test('PI-ADM-11 lee y guarda la configuración de cancelaciones', async () => {
        const r1 = await get('/admin/cancelaciones-config');
        expect(r1.status).toBe(200);
        expect(r1.body.configuracion).toEqual({ limite_cancelaciones: 3, dias_suspension_cancelaciones: 15 });
        const r2 = await put('/admin/cancelaciones-config', { limite_cancelaciones: 3, dias_suspension_cancelaciones: 15 });
        expect(r2.status).toBe(200);
        expect(r2.body.configuracion).toEqual({ limite_cancelaciones: 3, dias_suspension_cancelaciones: 15 });
    });

    test('PI-ADM-12 una clave que no existe se crea (guardarConfiguracion)', async () => {
        await sql("DELETE FROM configuracion_sistema WHERE clave = 'dias_suspension_cancelaciones'");
        const r1 = await get('/admin/cancelaciones-config');
        expect(r1.body.configuracion.dias_suspension_cancelaciones).toBe(15); // valor por defecto
        await put('/admin/cancelaciones-config', { limite_cancelaciones: 3, dias_suspension_cancelaciones: 15 });
        const [c] = await sql("SELECT valor FROM configuracion_sistema WHERE clave = 'dias_suspension_cancelaciones'");
        expect(c.valor).toBe('15');
    });
});

// ------------------------------------------------------------------
describe('Cuentas de admisión', () => {
    const nueva = {
        correo: 'ventanilla2@carenest.pe', contrasena: 'Admision2026', dni: '72000002',
        nombres: 'Rosa', apellidos: 'Caja', telefono: '972000002',
    };

    test('PI-ADM-13 crea una cuenta de admisión → 201 y puede iniciar sesión', async () => {
        const r = await post('/admin/usuario-admision', nueva);
        expect(r.status).toBe(201);
        const [u] = await sql('SELECT rol FROM usuarios WHERE id_usuario = ?', [r.body.id_usuario]);
        expect(u.rol).toBe('ADMISION');
        expect(await token(nueva.correo, nueva.contrasena)).toBeTruthy();
    });

    test('PI-ADM-14 correo o DNI repetido → 409', async () => {
        const r = await post('/admin/usuario-admision', nueva);
        expect(r.status).toBe(409);
        expect(r.body.mensaje).toBe('El correo o DNI ya están registrados');
    });

    test('PI-ADM-15 lista las cuentas de admisión', async () => {
        const r = await get('/admin/usuarios-admision');
        expect(r.status).toBe(200);
        expect(r.body.usuarios.map((u: any) => u.correo)).toEqual(
            expect.arrayContaining(['admision@carenest.pe', nueva.correo]));
        expect(r.body.usuarios[0]).toHaveProperty('activo', true);
    });
});

// ------------------------------------------------------------------
describe('Médicos (casos de error)', () => {
    test('PI-ADM-16 especialidad inactiva → 409', async () => {
        const { body } = await post('/admin/especialidad', { nombre: 'Oftalmologia Prueba' });
        await sql("UPDATE especialidades SET estado = 'INACTIVA' WHERE id_especialidad = ?", [body.id]);
        const r = await post('/admin/medico', {
            nombres: 'Raul', apellidos: 'Mora', id_especialidad: body.id, correo: 'raul.mora@carenest.pe',
            contrasena: 'Medico2026', dni: '72000003', colegiatura: '072003',
        });
        expect(r.status).toBe(409);
        expect(r.body.mensaje).toBe('La especialidad no existe o está inactiva');
    });

    test('PI-ADM-17 crear cuenta: ID inválido → 400, médico inexistente → 404', async () => {
        const datos = { correo: 'x.medico@carenest.pe', contrasena: 'Medico2026', dni: '72000004' };
        expect((await post('/admin/medico/0/cuenta', datos)).status).toBe(400);
        const r = await post('/admin/medico/99999/cuenta', datos);
        expect(r.status).toBe(404);
        expect(r.body.mensaje).toBe('El médico no existe');
    });

    test('PI-ADM-18 crear cuenta con correo ya usado → 409', async () => {
        const ins = await sql("INSERT INTO medicos (nombres, apellidos, id_especialidad) VALUES ('Ines', 'Paz', 1)");
        const r = await post(`/admin/medico/${ins.insertId}/cuenta`, {
            correo: 'juan@gmail.com', contrasena: 'Medico2026', dni: '72000005',
        });
        expect(r.status).toBe(409);
        expect(r.body.mensaje).toBe('El correo o DNI ya están registrados');
    });
});

// ------------------------------------------------------------------
describe('Cancelación masiva', () => {
    let idEsp: number, idMed: number;
    const FECHA = fechaLaborable(12);

    beforeAll(async () => {
        idEsp = (await post('/admin/especialidad', { nombre: 'Neumologia Prueba' })).body.id;
        idMed = await crearMedico(tAdmin, {
            nombres: 'Tomas', apellidos: 'Lara', id_especialidad: idEsp,
            correo: 'tomas.lara@carenest.pe', dni: '72000006', colegiatura: '072006',
        });
    });

    test('PI-ADM-19 sin citas ese día → 404', async () => {
        const r = await post('/admin/cancelacion-masiva', { fecha: FECHA, id_especialidad: idEsp, motivo: 'Feriado' });
        expect(r.status).toBe(404);
        expect(r.body.mensaje).toBe('No hay citas para cancelar en esa fecha y especialidad');
    });

    test('PI-ADM-20 cancela las citas, registra la fecha y avisa al paciente', async () => {
        const idCita = await crearCitaDirecta(idPaciente, idMed, FECHA, '09:00:00');
        const r = await post('/admin/cancelacion-masiva', { fecha: FECHA, id_especialidad: idEsp, motivo: 'Corte de luz' });
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({ citas_canceladas: 1, pacientes_notificados: 1 });
        expect(await estadoCita(idCita)).toBe('CANCELADA');

        const buzon = await request(app).get('/notificaciones/buzon').set('Authorization', `Bearer ${tPaciente}`);
        expect(buzon.body.notificaciones.map((n: any) => n.mensaje))
            .toContain('Su cita ha sido cancelada debido a: Corte de luz');
    });
});

// ------------------------------------------------------------------
describe('Programar disponibilidad y revisión diaria', () => {
    const MANANA_CERCA = fechaLaborable(2);   // dentro de los 5 días de aviso
    const LEJOS = fechaLaborable(13);
    let espA: number, espB: number, espC: number;
    let medA: number, medM: number, medN: number;
    let citaEspB: number, citaMedM: number, citaEspA: number;

    beforeAll(async () => {
        espA = (await post('/admin/especialidad', { nombre: 'Geriatria Prueba' })).body.id;
        espB = (await post('/admin/especialidad', { nombre: 'Urologia Prueba' })).body.id;
        espC = (await post('/admin/especialidad', { nombre: 'Reumatologia Prueba' })).body.id;
        medA = await crearMedico(tAdmin, { nombres: 'Alba', apellidos: 'Rios', id_especialidad: espA, correo: 'alba.rios@carenest.pe', dni: '72000007', colegiatura: '072007' });
        const medB = await crearMedico(tAdmin, { nombres: 'Bruno', apellidos: 'Sol', id_especialidad: espB, correo: 'bruno.sol@carenest.pe', dni: '72000008', colegiatura: '072008' });
        medM = await crearMedico(tAdmin, { nombres: 'Mario', apellidos: 'Cruz', id_especialidad: espC, correo: 'mario.cruz@carenest.pe', dni: '72000009', colegiatura: '072009' });
        medN = await crearMedico(tAdmin, { nombres: 'Nora', apellidos: 'Diaz', id_especialidad: espC, correo: 'nora.diaz@carenest.pe', dni: '72000010', colegiatura: '072010' });
        citaEspA = await crearCitaDirecta(idPaciente, medA, MANANA_CERCA, '10:00:00');
        citaEspB = await crearCitaDirecta(idPaciente, medB, LEJOS, '10:00:00');
        citaMedM = await crearCitaDirecta(idPaciente, medM, LEJOS, '11:00:00');
    });

    test('PI-ADM-21 programar sobre un ID que no existe → 400', async () => {
        const r1 = await post('/admin/programar-especialidad', { id: 99999, accion: 'INHABILITAR', fecha: LEJOS });
        expect(r1.status).toBe(400);
        expect(r1.body.mensaje).toBe('La especialidad no existe');
        const r2 = await post('/admin/programar-medico', { id: 99999, accion: 'INHABILITAR', fecha: LEJOS });
        expect(r2.status).toBe(400);
        expect(r2.body.mensaje).toBe('El médico no existe');
    });

    test('PI-ADM-22 acción no permitida → 400 por validación', async () => {
        const r = await post('/admin/programar-medico', { id: medM, accion: 'BORRAR', fecha: LEJOS });
        expect(r.status).toBe(400);
    });

    test('PI-ADM-23 programa inhabilitar y habilitar (especialidad y médico) → 200', async () => {
        // Especialidad A: se cierra hoy y vuelve en 2 días laborables (rango cerrado)
        expect((await post('/admin/programar-especialidad', { id: espA, accion: 'INHABILITAR', fecha: hoy() })).body.mensaje)
            .toBe(`Especialidad programada para inhabilitarse el ${hoy()}`);
        expect((await post('/admin/programar-especialidad', { id: espA, accion: 'HABILITAR', fecha: LEJOS })).body.mensaje)
            .toBe(`Especialidad programada para habilitarse el ${LEJOS}`);
        // Especialidad B: se cierra desde LEJOS sin fecha de vuelta
        await post('/admin/programar-especialidad', { id: espB, accion: 'INHABILITAR', fecha: LEJOS });
        // Especialidad C: reapertura cercana (debe avisar a los pacientes)
        await post('/admin/programar-especialidad', { id: espC, accion: 'HABILITAR', fecha: MANANA_CERCA });

        // Médico M: se cierra desde LEJOS sin fecha de vuelta
        expect((await post('/admin/programar-medico', { id: medM, accion: 'INHABILITAR', fecha: LEJOS })).body.mensaje)
            .toBe(`Médico programado para inhabilitarse el ${LEJOS}`);
        // Médico N: se cierra hoy y su reapertura ya llegó (hoy)
        await post('/admin/programar-medico', { id: medN, accion: 'INHABILITAR', fecha: hoy() });
        expect((await post('/admin/programar-medico', { id: medN, accion: 'HABILITAR', fecha: hoy() })).body.mensaje)
            .toBe(`Médico programado para habilitarse el ${hoy()}`);
    });

    test('PI-ADM-24 la revisión diaria cancela, inhabilita, avisa y reactiva', async () => {
        const r = await post('/admin/ejecutar-revision');
        expect(r.status).toBe(200);
        expect(r.body.ok).toBe(true);
        expect(r.body.citasCanceladas).toBeGreaterThanOrEqual(3);
        expect(r.body.avisosEnviados).toBeGreaterThanOrEqual(2);

        // Citas canceladas con su mensaje correspondiente
        expect(await estadoCita(citaEspA)).toBe('CANCELADA');
        expect(await estadoCita(citaEspB)).toBe('CANCELADA');
        expect(await estadoCita(citaMedM)).toBe('CANCELADA');
        const mensajes = (await sql('SELECT mensaje FROM notificaciones WHERE id_usuario = ?', [idPaciente])).map((n: any) => n.mensaje);
        expect(mensajes).toContain(`Tu cita de Geriatria Prueba fue cancelada porque la especialidad no atenderá en esa fecha. Podrás reservar nuevamente desde el ${LEJOS}.`);
        expect(mensajes).toContain('Tu cita de Urologia Prueba fue cancelada porque la especialidad no atenderá en esa fecha.');
        expect(mensajes).toContain('Tu cita con el Dr. Mario Cruz fue cancelada porque no atenderá en esa fecha.');
        expect(mensajes).toContain(`La especialidad Reumatologia Prueba estará disponible desde el ${MANANA_CERCA}. ¡Ya puedes agendar tu cita!`);
        expect(mensajes).toContain(`El Dr. Nora Diaz estará disponible desde el ${hoy()}. ¡Ya puedes agendar tu cita!`);

        // Especialidad A se apagó hoy; el médico N ya volvió (ACTIVO y sin fechas)
        const [a] = await sql('SELECT estado FROM especialidades WHERE id_especialidad = ?', [espA]);
        expect(a.estado).toBe('INACTIVA');
        const [n] = await sql('SELECT estado, fecha_inhabilitacion, fecha_habilitacion FROM medicos WHERE id_medico = ?', [medN]);
        expect(n).toEqual({ estado: 'ACTIVO', fecha_inhabilitacion: null, fecha_habilitacion: null });
    });

    test('PI-ADM-25 correr la revisión otra vez no repite cancelaciones ni avisos', async () => {
        const r = await post('/admin/ejecutar-revision');
        expect(r.body).toMatchObject({ ok: true, citasCanceladas: 0, avisosEnviados: 0 });
    });

    test('PI-ADM-26 cancelar una programación limpia la fecha', async () => {
        await post('/admin/cancelar-programacion-especialidad', { id: espB, cual: 'INHABILITAR' });
        await post('/admin/cancelar-programacion-especialidad', { id: espC, cual: 'HABILITAR' });
        await post('/admin/cancelar-programacion-medico', { id: medM, cual: 'INHABILITAR' });
        const r = await post('/admin/cancelar-programacion-medico', { id: medA, cual: 'HABILITAR' });
        expect(r.status).toBe(200);
        expect(r.body.mensaje).toBe('Programación cancelada');
        const [b] = await sql('SELECT fecha_inhabilitacion FROM especialidades WHERE id_especialidad = ?', [espB]);
        const [m] = await sql('SELECT fecha_inhabilitacion FROM medicos WHERE id_medico = ?', [medM]);
        expect(b.fecha_inhabilitacion).toBeNull();
        expect(m.fecha_inhabilitacion).toBeNull();
    });

    test('PI-ADM-27 la lista de médicos muestra estado y fechas programadas', async () => {
        await post('/admin/programar-medico', { id: medM, accion: 'INHABILITAR', fecha: '2030-03-01' });
        const r = await get('/admin/medicos');
        const m = r.body.medicos.find((x: any) => x.id_medico === medM);
        expect(m).toMatchObject({ estado: 'ACTIVO', fecha_inhabilitacion: '2030-03-01', fecha_habilitacion: null, tiene_cuenta: true });
        await post('/admin/cancelar-programacion-medico', { id: medM, cual: 'INHABILITAR' });
    });
});

// ------------------------------------------------------------------
describe('Reporte de citas (GET /admin/reportes/citas)', () => {
    test('PI-ADM-28 sin filtros devuelve citas y totales por estado', async () => {
        const r = await get('/admin/reportes/citas');
        expect(r.status).toBe(200);
        const t = r.body.totales;
        expect(t.total).toBe(r.body.citas.length);
        expect(t.completadas + t.canceladas + t.faltas + t.reservadas).toBeLessThanOrEqual(t.total);
    });

    test('PI-ADM-29 con todos los filtros', async () => {
        const r = await get(`/admin/reportes/citas?desde=${hoy()}&hasta=2099-12-31&id_especialidad=1&id_medico=1&estado=RESERVADA`);
        expect(r.status).toBe(200);
        for (const c of r.body.citas) {
            expect(c).toMatchObject({ especialidad: 'Medicina General', medico: 'Carlos Lopez', estado: 'RESERVADA' });
        }
    });

    test.each([
        ['desde=2026/01/01', 'La fecha "desde" no es válida'],
        ['hasta=ayer', 'La fecha "hasta" no es válida'],
        ['desde=2026-05-10&hasta=2026-05-01', 'La fecha "desde" no puede ser mayor que "hasta"'],
        ['estado=PERDIDA', 'El estado no es válido'],
    ])('PI-ADM-30 filtro inválido (%s) → 400', async (query, mensaje) => {
        const r = await get(`/admin/reportes/citas?${query}`);
        expect(r.status).toBe(400);
        expect(r.body.mensaje).toBe(mensaje);
    });

    test('PI-ADM-31 GET /citas/todas lista todas las citas para el administrador', async () => {
        const r = await get('/citas/todas');
        expect(r.status).toBe(200);
        expect(r.body.total).toBe(r.body.citas.length);
        expect(r.body.total).toBeGreaterThan(0);
    });
});
