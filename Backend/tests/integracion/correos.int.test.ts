// =================================================================
// PRUEBAS DE INTEGRACIÓN — Correos remitentes, envío de correos y
// recordatorios automáticos de 24 horas.
// API real (Express) + MySQL real (BD carenest_test).
//
// El servidor SMTP se reemplaza por un doble (jest.mock de nodemailer):
// así se prueba toda la lógica de envío y "failover" entre remitentes
// sin mandar correos reales ni usar contraseñas reales.
// Pacientes propios de este archivo: DNI 75xxxxxx.
// =================================================================
import request from 'supertest';

const enviados: { from: string; to: string; subject: string }[] = [];
const transportes: { host: string; port: number; secure: boolean }[] = [];

jest.mock('nodemailer', () => ({
    createTransport: (opciones: any) => {
        transportes.push({ host: opciones.host, port: opciones.port, secure: opciones.secure });
        return {
            sendMail: async (correo: any) => {
                // El remitente "caido" siempre falla; el destinatario "rebota" rechaza todo
                if (opciones.auth.user.startsWith('caido') || correo.to.startsWith('rebota')) {
                    throw new Error('SMTP no disponible');
                }
                enviados.push({ from: correo.from, to: correo.to, subject: correo.subject });
            },
        };
    },
}));

import { app, conectarBD, desconectarBD, token, sql, crearCitaDirecta } from '../helpers/app';
import { crearPaciente } from '../helpers/pacientes';
import { NotificacionService } from '../../src/modules/notificaciones/application/services/notificacion.service';

let tAdmin: string;
const conAdmin = (r: request.Test) => r.set('Authorization', `Bearer ${tAdmin}`);
const get  = (url: string) => conAdmin(request(app).get(url));
const post = (url: string, body: object = {}) => conAdmin(request(app).post(url)).send(body);

beforeAll(async () => {
    await conectarBD();
    tAdmin = await token('admin@carenest.pe');
    jest.spyOn(console, 'error').mockImplementation(() => undefined); // silencia los fallos simulados
});
afterAll(async () => {
    jest.restoreAllMocks();
    await desconectarBD();
});

// ------------------------------------------------------------------
describe('Correos remitentes (CRUD)', () => {
    let idCaido: number;

    test('PI-COR-01 sin remitentes activos no se envía nada', async () => {
        await sql('DELETE FROM correos_remitentes');
        const r = await post('/notificaciones/enviar-correos');
        expect(r.status).toBe(200);
        expect(r.body.resultado).toEqual({ enviados: 0, fallidos: 0, sinCorreo: 0, remitentesActivos: 0 });
    });

    test('PI-COR-02 agrega remitentes; la lista no expone la contraseña', async () => {
        const r1 = await post('/notificaciones/remitentes', {
            correo: 'caido@carenest.pe', app_password: 'clave-de-prueba', nombre_remitente: 'CareNest', prioridad: 0,
        });
        expect(r1.status).toBe(201);
        idCaido = r1.body.remitente.id_remitente;
        const r2 = await post('/notificaciones/remitentes', {
            correo: 'avisos@carenest.pe', app_password: 'clave-de-prueba', host: 'smtp.prueba.pe', puerto: 465, prioridad: 1,
        });
        expect(r2.status).toBe(201);

        const l = await get('/notificaciones/remitentes');
        expect(l.status).toBe(200);
        expect(l.body.remitentes.map((x: any) => x.correo)).toEqual(['caido@carenest.pe', 'avisos@carenest.pe']);
        expect(l.body.remitentes[0]).toMatchObject({ tiene_password: true, activo: true });
        expect(l.body.remitentes[0]).not.toHaveProperty('app_password');
    });

    test('PI-COR-03 correo remitente repetido → 400', async () => {
        const r = await post('/notificaciones/remitentes', { correo: 'caido@carenest.pe', app_password: 'x' });
        expect(r.status).toBe(400);
        expect(r.body.mensaje).toBe('Ese correo remitente ya está registrado');
    });

    test('PI-COR-04 datos inválidos → 400 por validación', async () => {
        expect((await post('/notificaciones/remitentes', { correo: 'no-es-correo' })).status).toBe(400);
    });

    test('PI-COR-05 actualizar con y sin nueva contraseña', async () => {
        const r1 = await conAdmin(request(app).put(`/notificaciones/remitentes/${idCaido}`))
            .send({ correo: 'caido@carenest.pe', app_password: 'otra-clave', nombre_remitente: 'Policlínico', prioridad: 0 });
        expect(r1.status).toBe(200);
        const [a] = await sql('SELECT app_password, nombre_remitente FROM correos_remitentes WHERE id_remitente = ?', [idCaido]);
        expect(a).toMatchObject({ app_password: 'otra-clave', nombre_remitente: 'Policlínico' });

        // Los campos opcionales que no se envían vuelven a su valor por defecto
        await conAdmin(request(app).put(`/notificaciones/remitentes/${idCaido}`))
            .send({ correo: 'caido@carenest.pe', app_password: 'otra-clave' });
        const [b] = await sql('SELECT nombre_remitente, prioridad, activo FROM correos_remitentes WHERE id_remitente = ?', [idCaido]);
        expect(b).toMatchObject({ nombre_remitente: null, prioridad: 0 });
        expect(Number(b.activo)).toBe(1);
    });
});

// ------------------------------------------------------------------
describe('Envío de correos pendientes', () => {
    let conCorreo: number, rebota: number, sinCorreo: number;

    beforeAll(async () => {
        await sql('UPDATE notificaciones SET correo_enviado = 1'); // empieza sin pendientes de otros archivos
        conCorreo = (await crearPaciente('Clara', 'Nunez Ortiz', '75000001', 'clara.correos@gmail.com')).id;
        rebota = (await crearPaciente('Raul', 'Vera Campos', '75000002', 'rebota.correos@gmail.com')).id;
        const fam = await sql("INSERT INTO usuarios (rol, dni, nombres, apellidos, id_tutor, parentesco) VALUES ('FAMILIAR', '75000003', 'Nino', 'Vera', ?, 'Padre')", [rebota]);
        sinCorreo = Number(fam.insertId);
        const insertar = (id: number, tipo: string, msg: string) => sql(
            'INSERT INTO notificaciones (id_usuario, tipo, mensaje, enviado, leida, fecha_programada, correo_enviado) VALUES (?, ?, ?, 1, 0, NOW() - INTERVAL 1 MINUTE, 0)',
            [id, tipo, msg]);
        await insertar(conCorreo, 'RECORDATORIO', 'Tienes una cita mañana');
        await insertar(conCorreo, 'CANCELACION', 'Tu cita fue cancelada');
        await insertar(rebota, 'RECORDATORIO', 'Mensaje que rebota');
        await insertar(sinCorreo, 'RECORDATORIO', 'Familiar sin correo');
    });

    test('PI-COR-06 cuenta los pendientes', async () => {
        const r = await get('/notificaciones/correos-pendientes');
        expect(r.status).toBe(200);
        expect(r.body.pendientes).toBe(4);
    });

    test('PI-COR-07 si el primer remitente falla usa el siguiente (failover)', async () => {
        const r = await post('/notificaciones/enviar-correos');
        expect(r.status).toBe(200);
        expect(r.body.resultado).toEqual({ enviados: 2, fallidos: 1, sinCorreo: 1, remitentesActivos: 2 });
        expect(r.body.mensaje).toBe('Envío ejecutado: 2 enviado(s), 1 fallido(s), 1 sin correo.');

        expect(enviados.map(e => e.to)).toEqual(['clara.correos@gmail.com', 'clara.correos@gmail.com']);
        // Todos salieron por el segundo remitente, con el nombre de la institución
        for (const e of enviados) expect(e.from).toMatch(/^".+" <avisos@carenest\.pe>$/);
        expect(new Set(enviados.map(e => e.subject)).size).toBe(2); // asunto distinto para recordatorio y cancelación

        // 465 = SSL directo; sin host se usa Gmail en el 587
        expect(transportes).toEqual(expect.arrayContaining([
            { host: 'smtp.gmail.com', port: 587, secure: false },
            { host: 'smtp.prueba.pe', port: 465, secure: true },
        ]));
    });

    test('PI-COR-08 solo quedan pendientes los que no se pudieron enviar', async () => {
        const r = await get('/notificaciones/correos-pendientes');
        expect(r.body.pendientes).toBe(2); // el que rebotó y el familiar sin correo
    });

    test('PI-COR-09 eliminar un remitente', async () => {
        const [c] = await sql("SELECT id_remitente FROM correos_remitentes WHERE correo = 'caido@carenest.pe'");
        const r = await conAdmin(request(app).delete(`/notificaciones/remitentes/${c.id_remitente}`));
        expect(r.status).toBe(200);
        expect(r.body.mensaje).toBe('Remitente eliminado');
        const l = await get('/notificaciones/remitentes');
        expect(l.body.remitentes).toHaveLength(1);
    });
});

// ------------------------------------------------------------------
describe('Recordatorios automáticos (24 horas antes)', () => {
    test('PI-COR-10 crea un recordatorio para la cita de mañana y no lo duplica', async () => {
        const p = await crearPaciente('Elisa', 'Rojas Mora', '75000004', 'elisa.correos@gmail.com');
        const en24h = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const fecha = `${en24h.getFullYear()}-${String(en24h.getMonth() + 1).padStart(2, '0')}-${String(en24h.getDate()).padStart(2, '0')}`;
        const hora = `${String(en24h.getHours()).padStart(2, '0')}:${String(en24h.getMinutes()).padStart(2, '0')}:00`;
        const idCita = await crearCitaDirecta(p.id, 4, fecha, hora);

        const servicio = new NotificacionService();
        const r1 = await servicio.generarRecordatorios24h();
        expect(r1.recordatorios_creados).toBeGreaterThanOrEqual(1);

        const [n] = await sql("SELECT mensaje FROM notificaciones WHERE id_cita = ? AND tipo = 'RECORDATORIO'", [idCita]);
        expect(n.mensaje).toMatch(/^¡Elisa, tienes una cita programada para el .+ en la especialidad de Obstetricia!$/);

        const r2 = await servicio.generarRecordatorios24h();
        expect(r2.recordatorios_creados).toBe(0);
        expect(r2.citas_encontradas).toBeGreaterThanOrEqual(1);
    });
});
