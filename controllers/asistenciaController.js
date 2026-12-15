const asyncHandler = require('express-async-handler');
const jwt = require('jsonwebtoken');
const { QueryTypes } = require('sequelize');
const { getModels } = require('../models/index.js');

// La columna checkin_at se agrega de forma perezosa (una sola vez por proceso)
// para no depender de migraciones manuales en producción.
let ensurePromise = null;
const ensureCheckinColumn = (sequelize) => {
  if (!ensurePromise) {
    ensurePromise = sequelize
      .query('ALTER TABLE evento_inscripciones ADD COLUMN IF NOT EXISTS checkin_at TIMESTAMPTZ')
      .catch((error) => {
        ensurePromise = null;
        throw error;
      });
  }
  return ensurePromise;
};

const esRolEstudiante = (req) =>
  String(req.user?.role || '').toLowerCase() === 'estudiante';

const firmarTicket = (idevento, idestudiante) =>
  jwt.sign(
    { tipo: 'evento_checkin', idevento: Number(idevento), idestudiante: Number(idestudiante) },
    process.env.JWT_SECRET,
    { expiresIn: '180d' }
  );

// GET /eventos/:id/mi-ticket  (estudiante autenticado)
const getMiTicket = asyncHandler(async (req, res) => {
  const models = getModels();
  const { Estudiante, Evento } = models;
  const idevento = Number(req.params.id);

  if (isNaN(idevento)) {
    return res.status(400).json({ message: 'ID de evento inválido' });
  }

  const estudiante = await Estudiante.findOne({
    where: { idusuario: req.user.idusuario },
    raw: true,
  });

  if (!estudiante) {
    return res.status(404).json({ message: 'Perfil de estudiante no encontrado' });
  }

  const idestudiante = estudiante.idEstudiante ?? estudiante.idestudiante;
  if (!idestudiante) {
    return res.status(404).json({ message: 'Perfil de estudiante inválido' });
  }

  const evento = await Evento.findByPk(idevento);
  if (!evento) {
    return res.status(404).json({ message: 'Evento no encontrado' });
  }

  const inscripcion = await models.sequelize.query(
    `SELECT 1 FROM evento_inscripciones
     WHERE idevento = :idevento AND idestudiante = :idestudiante
     LIMIT 1`,
    {
      replacements: { idevento, idestudiante },
      type: QueryTypes.SELECT,
    }
  );

  if (!inscripcion.length) {
    return res.status(403).json({ message: 'No estás inscrito en este evento' });
  }

  let checkinAt = null;
  try {
    await ensureCheckinColumn(models.sequelize);
    const checkin = await models.sequelize.query(
      `SELECT checkin_at FROM evento_inscripciones
       WHERE idevento = :idevento AND idestudiante = :idestudiante
       LIMIT 1`,
      {
        replacements: { idevento, idestudiante },
        type: QueryTypes.SELECT,
      }
    );
    checkinAt = checkin[0]?.checkin_at || null;
  } catch (e) {
    console.error('[mi-ticket] No se pudo leer checkin_at:', e.message);
  }

  return res.json({
    token: firmarTicket(idevento, idestudiante),
    idevento,
    idestudiante,
    codigoestudiante: estudiante.codigoestudiante || null,
    checkin_at: checkinAt,
    evento: {
      idevento,
      nombreevento: evento.nombreevento,
      fechaevento: evento.fechaevento,
      horaevento: evento.horaevento,
      lugarevento: evento.lugarevento,
    },
  });
});

const obtenerInscripcion = async (sequelize, idevento, idestudiante) => {
  const rows = await sequelize.query(
    `SELECT ei.idestudiante, ei.checkin_at,
            u.nombre, u.apellidopat, u.apellidomat, u.email,
            est.codigoestudiante
     FROM evento_inscripciones ei
     JOIN estudiante est ON est.idestudiante = ei.idestudiante
     JOIN usuario u ON u.idusuario = est.idusuario
     WHERE ei.idevento = :idevento AND ei.idestudiante = :idestudiante
     LIMIT 1`,
    {
      replacements: { idevento, idestudiante },
      type: QueryTypes.SELECT,
    }
  );
  return rows[0] || null;
};

// POST /eventos/:id/checkin  (organizador)
// Acepta { token } (QR escaneado) o { idestudiante } (registro manual).
const registrarCheckin = asyncHandler(async (req, res) => {
  const models = getModels();
  const { sequelize, Evento } = models;
  const idevento = Number(req.params.id);

  if (isNaN(idevento)) {
    return res.status(400).json({ message: 'ID de evento inválido' });
  }

  if (esRolEstudiante(req)) {
    return res.status(403).json({ message: 'Solo el organizador puede registrar la asistencia' });
  }

  const evento = await Evento.findByPk(idevento);
  if (!evento) {
    return res.status(404).json({ message: 'Evento no encontrado' });
  }

  let idestudiante = null;
  const tokenQR = typeof req.body?.token === 'string' ? req.body.token.trim() : '';

  if (tokenQR) {
    let decoded;
    try {
      decoded = jwt.verify(tokenQR, process.env.JWT_SECRET);
    } catch (error) {
      return res.status(400).json({ message: 'QR inválido o expirado' });
    }

    if (decoded.tipo !== 'evento_checkin') {
      return res.status(400).json({ message: 'El código no es un ticket de asistencia' });
    }
    if (Number(decoded.idevento) !== idevento) {
      return res.status(400).json({ message: 'El ticket no corresponde a este evento' });
    }
    idestudiante = Number(decoded.idestudiante);
  } else if (req.body?.idestudiante !== undefined) {
    idestudiante = Number(req.body.idestudiante);
  }

  if (!idestudiante || isNaN(idestudiante)) {
    return res.status(400).json({ message: 'Debes enviar un token QR o un idestudiante' });
  }

  await ensureCheckinColumn(sequelize);

  const inscripcion = await obtenerInscripcion(sequelize, idevento, idestudiante);
  if (!inscripcion) {
    return res.status(404).json({ message: 'El estudiante no está inscrito en este evento' });
  }

  const yaRegistrado = Boolean(inscripcion.checkin_at);

  if (!yaRegistrado) {
    await sequelize.query(
      `UPDATE evento_inscripciones
       SET checkin_at = NOW()
       WHERE idevento = :idevento AND idestudiante = :idestudiante AND checkin_at IS NULL`,
      { replacements: { idevento, idestudiante }, type: QueryTypes.UPDATE }
    );
  }

  const nombreCompleto = [inscripcion.nombre, inscripcion.apellidopat, inscripcion.apellidomat]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  return res.json({
    ok: true,
    ya_registrado: yaRegistrado,
    mensaje: yaRegistrado
      ? `La asistencia de ${nombreCompleto} ya estaba registrada`
      : `Asistencia registrada para ${nombreCompleto}`,
    estudiante: {
      idestudiante,
      nombre: nombreCompleto,
      codigoestudiante: inscripcion.codigoestudiante || null,
    },
    checkin_at: inscripcion.checkin_at || new Date().toISOString(),
    evento: { idevento, nombreevento: evento.nombreevento },
  });
});

// GET /eventos/:id/asistencia  (organizador)
const getAsistencia = asyncHandler(async (req, res) => {
  const models = getModels();
  const { sequelize, Evento } = models;
  const idevento = Number(req.params.id);

  if (isNaN(idevento)) {
    return res.status(400).json({ message: 'ID de evento inválido' });
  }

  if (esRolEstudiante(req)) {
    return res.status(403).json({ message: 'Solo el organizador puede consultar la asistencia' });
  }

  const evento = await Evento.findByPk(idevento);
  if (!evento) {
    return res.status(404).json({ message: 'Evento no encontrado' });
  }

  await ensureCheckinColumn(sequelize);

  const rows = await sequelize.query(
    `SELECT est.idestudiante, u.nombre, u.apellidopat, u.apellidomat, u.email,
            est.codigoestudiante, est.semestre, est.telefono,
            c.nombre_carrera AS carrera,
            ei.fecha_inscripcion, ei.checkin_at
     FROM evento_inscripciones ei
     JOIN estudiante est ON est.idestudiante = ei.idestudiante
     JOIN usuario u ON u.idusuario = est.idusuario
     LEFT JOIN carrera c ON c.idcarrera = est.idcarrera
     WHERE ei.idevento = :idevento
     ORDER BY u.apellidopat ASC, u.nombre ASC`,
    { replacements: { idevento }, type: QueryTypes.SELECT }
  );

  const estudiantes = rows.map((row) => ({
    idestudiante: row.idestudiante,
    nombre: [row.nombre, row.apellidopat, row.apellidomat]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
    email: row.email,
    codigoestudiante: row.codigoestudiante,
    carrera: row.carrera,
    semestre: row.semestre,
    telefono: row.telefono,
    fecha_inscripcion: row.fecha_inscripcion,
    checkin_at: row.checkin_at,
    asistio: Boolean(row.checkin_at),
  }));

  const totalInscritos = estudiantes.length;
  const totalAsistentes = estudiantes.filter((e) => e.asistio).length;

  return res.json({
    idevento,
    evento: { idevento, nombreevento: evento.nombreevento, fechaevento: evento.fechaevento },
    total_inscritos: totalInscritos,
    total_asistentes: totalAsistentes,
    porcentaje_asistencia: totalInscritos
      ? Math.round((totalAsistentes * 100) / totalInscritos)
      : 0,
    estudiantes,
  });
});

module.exports = { getMiTicket, registrarCheckin, getAsistencia };
