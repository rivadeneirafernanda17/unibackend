const  express = require('express');
const  { Op } = require('sequelize');
const  { getModels } = require('../models/index.js');
const  { 
  createEvento,
  getAllEventos, 
  getEventoById,
  updateEvento, 
  deleteEvento,
  getEventosNoAprobados,
  getEventosAprobados,
  aprobarEvento,rechazarEvento,
  getDashboardStats,
  getHistoricalData,
  getEventosAprobadosPorFacultad,
  getEventosRechazados,
  getEventos,
  getEventosAprobadosPorFacultadYFecha,
  getEventosVencidos,
  //getEventosPendientesPorArea
  } = require('../controllers/proyectoController.js');
const { registrarEventoEstudiante } = require('../controllers/estudiantesController.js');
const { getMiTicket, registrarCheckin, getAsistencia } = require('../controllers/asistenciaController.js');
const {enviarNotificacionTelegram} = require('../controllers/botController.js');
const  {protect,authorize,protect1} = require('../middleware/authMiddleware.js');
const { getInformeEvento,guardarInformeEvento } = require('../controllers/informeEventoController.js');
const router = express.Router();

router.use((req, res, next) => {
  console.log(`[RUTA] ${req.method} ${req.path} - Params:`, req.params, '- Body:', req.body);
  next();
});

const soloEventoExternoPublico = async (req, res, next) => {
  try {
    const { Evento } = getModels();
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ message: 'ID de evento inválido' });
    const evento = await Evento.findByPk(id);
    const esExterno = evento && (
      evento.evento_externo === true ||
      evento.evento_externo === 'true' ||
      evento.evento_externo === 1 ||
      evento.evento_externo === '1'
    );
    if (!evento || evento.estado !== 'aprobado' || !esExterno) {
      return res.status(404).json({ message: 'Evento externo no encontrado' });
    }
    next();
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

router.get('/publico/:id', soloEventoExternoPublico, getEventoById);

router.get('/pendientes',protect, getEventosNoAprobados);
router.get('/aprobados',protect, getEventosAprobados);
router.get('/vencidos',protect, getEventosVencidos);
router.get('/aprobados-por-facultad',protect, getEventosAprobadosPorFacultad);
router.get('/aprobados-por-facultad-y-fecha',protect, getEventosAprobadosPorFacultadYFecha);
router.get('/dashboard/stats', protect, getDashboardStats);
router.get('/dashboard/historical', protect, getHistoricalData);
router.get('/rechazados',protect, getEventosRechazados);
//router.get('/details/:id', getEventDetailsById);


//router.get('/listar-pendientes', pendientes); // si necesitas esta ruta
//router.get('/pendientes',protect, getEventosPendientesPorArea);
router.put('/:id/approve', protect, aprobarEvento);
router.put('/:id/reject', protect, rechazarEvento);
router.put('/:id', protect, updateEvento);
router.put('/:id/cancel', protect, rechazarEvento);
//router.delete('/:id', protect, deleteEvento);
router.post('/', protect, createEvento);
router.get('/con-facultad', getEventos);
router.get('/', protect, getAllEventos);
router.get('/:id', protect, getEventoById);

router.get('/:id/informe', protect, getInformeEvento);
router.post('/:id/informe', protect, guardarInformeEvento);
router.post('/:id/registrar', protect, registrarEventoEstudiante);
router.get('/:id/mi-ticket', protect, getMiTicket);
router.post('/:id/checkin', protect, registrarCheckin);
router.get('/:id/asistencia', protect, getAsistencia);
//router.get('/mios/aprobados',protect, getAprobados);


//router.get('/debug/:id',debugEventoById);



//router.get('/pendientes',pendientes);

module.exports = router;