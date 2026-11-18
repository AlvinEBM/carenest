// Ayudante: crea pacientes nuevos para las pruebas de integración.
// Cada archivo de pruebas usa su propio rango de DNI para que no
// choquen entre sí aunque compartan la misma BD (carenest_test).
import request from 'supertest';
import { app, sql, token } from './app';

export const CLAVE_PACIENTE = 'Clinica2026';

export async function crearPaciente(nombres: string, apellidos: string, dni: string, correo: string) {
    const r = await request(app).post('/auth/register').send({
        nombres, apellidos, dni, telefono: `9${dni}`, correo, contrasena: CLAVE_PACIENTE, genero: 'Femenino',
    });
    if (r.status !== 201) throw new Error(`Registro falló para ${correo}: ${r.status} ${JSON.stringify(r.body)}`);
    const [u] = await sql('SELECT id_usuario FROM usuarios WHERE correo = ?', [correo]);
    return { id: Number(u.id_usuario), token: await token(correo, CLAVE_PACIENTE) };
}

/** Crea un médico (con su cuenta) en una especialidad y devuelve su id. */
export async function crearMedico(tAdmin: string, datos: { nombres: string; apellidos: string; id_especialidad: number; correo: string; dni: string; colegiatura: string }) {
    const r = await request(app).post('/admin/medico').set('Authorization', `Bearer ${tAdmin}`)
        .send({ ...datos, contrasena: 'Medico2026' });
    if (r.status !== 201) throw new Error(`No se creó el médico: ${r.status} ${JSON.stringify(r.body)}`);
    return Number(r.body.id_medico);
}
