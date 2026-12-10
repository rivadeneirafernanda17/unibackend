const cron = require('node-cron');
const { getModels } = require('../models/index');
const { Op } = require('sequelize');
const predictionService = require('../services/predictionService');

cron.schedule('0 8 * * *', async () => {
  console.log('🤖 Ejecutando análisis predictivo de asistencia...');
  try {
    const analisis = await predictionService.generarAnalisisCompleto();
    console.log(`✅ Análisis completado para ${analisis.length} eventos`);
    
    // Aquí puedes enviar notificaciones por Telegram o Socket
    // si algún evento tiene baja predicción de asistencia
    analisis.forEach(evento => {
      if (evento.tasa_asistencia_esperada !== 'N/A') {
        const tasa = parseFloat(evento.tasa_asistencia_esperada);
        if (tasa < 50) {
          console.log(`⚠️ Alerta: Evento "${evento.titulo}" tiene baja asistencia esperada (${evento.tasa_asistencia_esperada})`);
          // Aquí llamarías a tu servicio de notificaciones
        }
      }
    });
  } catch (error) {
    console.error('❌ Error en cron de predicciones:', error);
  }
});

const DIAS_GRACIA_INFORME = 3;

const normalizarHora = (h) => {
  const m = String(h || '').match(/(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
};

const marcarEventosVencidos = async () => {
  console.log('🔄 [CRON] Iniciando revisión de eventos ejecutados...');

  try {
    const { Evento, InformeEvento } = getModels();
    const sequelize = getModels().sequelize;

    // Horario local de la app (La Paz, UTC-4, sin horario de verano). Las fechas/horas
    // de los eventos se guardan en hora local, por eso se compara contra la hora local.
    // La columna fechaevento es VARCHAR y puede guardar '2026-09-14' o
    // '2026-09-14 00:00:00.000 +00:00'; por eso se compara solo la parte de fecha.
    const ahoraLocal = new Date(Date.now() - 4 * 60 * 60 * 1000);
    const hoyLocal = ahoraLocal.toISOString().slice(0, 10);   // YYYY-MM-DD
    const horaLocal = ahoraLocal.toISOString().slice(11, 16); // HH:mm

    // 🕓 PERIODO DE GRACIA para subir el informe. Pasado este plazo, un evento
    // ejecutado SIN informe finalizado pasa a 'vencido' (informe atrasado).
    const haceGracia = new Date(ahoraLocal.getTime() - DIAS_GRACIA_INFORME * 24 * 60 * 60 * 1000);
    const fechaTope = haceGracia.toISOString().slice(0, 10); // YYYY-MM-DD
    console.log('📅 Hoy (local UTC-4):', hoyLocal, horaLocal, '| Gracia desde fecha <', fechaTope);

    const eventoYaTermino = (e) => {
      const fechaEv = String(e.fechaevento || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaEv)) return false;
      if (fechaEv < hoyLocal) return true;
      if (fechaEv > hoyLocal) return false;
      const horaEv = normalizarHora(e.horaevento);
      if (!horaEv) return true; // mismo día sin hora: se considera terminado
      return horaEv <= horaLocal;
    };

    const pasoLaGracia = (e) => {
      const fechaEv = String(e.fechaevento || '').slice(0, 10);
      if (fechaEv < fechaTope) return true;
      if (fechaEv > fechaTope) return false;
      const horaEv = normalizarHora(e.horaevento);
      return !horaEv || horaEv <= horaLocal;
    };

    // Candidatos: eventos que ya debieron ejecutarse y aún no están en estado terminal
    const candidatos = await Evento.findAll({
      where: {
        [Op.and]: [
          sequelize.where(sequelize.fn('LEFT', sequelize.col('fechaevento'), 10), Op.lte, hoyLocal),
          { estado: { [Op.in]: ['aprobado', 'activo', 'completado'] } }
        ]
      }
    });

    const terminados = candidatos.filter(eventoYaTermino);

    // Informes ya finalizados: esos eventos no deben marcarse como 'vencido'
    const idsTerminados = terminados.map(e => e.idevento);
    const informesFinalizados = idsTerminados.length
      ? await InformeEvento.findAll({
          where: { idevento: { [Op.in]: idsTerminados }, estado: 'finalizado' },
          attributes: ['idevento']
        })
      : [];
    const setInformeFinalizado = new Set(informesFinalizados.map(i => Number(i.idevento)));

    const aCompletar = []; // evento ejecutado, dentro del plazo para subir informe
    const aVencer = [];    // evento ejecutado, sin informe y ya pasó la gracia
    const aFinalizar = []; // evento ejecutado con informe finalizado (normaliza estado)

    terminados.forEach(e => {
      if (setInformeFinalizado.has(Number(e.idevento))) {
        if (e.estado !== 'finalizado') aFinalizar.push(e.idevento);
        return;
      }
      if (pasoLaGracia(e)) {
        aVencer.push(e.idevento);
      } else {
        aCompletar.push(e.idevento);
      }
    });

    console.log(`📋 Terminados: ${terminados.length} | Completar: ${aCompletar.length} | Vencidos: ${aVencer.length} | Finalizados: ${aFinalizar.length}`);

    const aplicar = async (ids, estado) => {
      if (ids.length === 0) return 0;
      const [cantidad] = await Evento.update(
        { estado },
        { where: {
            idevento: { [Op.in]: ids },
            estado: { [Op.in]: ['aprobado', 'activo', 'completado'] }
        }}
      );
      return cantidad;
    };

    const completados = await aplicar(aCompletar, 'completado');
    const vencidos = await aplicar(aVencer, 'vencido');
    const finalizados = await aplicar(aFinalizar, 'finalizado');

    console.log(`✅ Actualizados → completado: ${completados} | vencido: ${vencidos} | finalizado: ${finalizados}`);

    // Verificar que se guardó
    const verificacion = await Evento.count({
      where: { estado: 'vencido' }
    });
    console.log(`🔍 Total eventos 'vencido' en BD: ${verificacion}`);

  } catch (error) {
    console.error('❌ Error:', error.message);
    console.error(error.stack);
  }
};

const limpiarEventosMuyAntiguos = async () => {
  try {
    const { Evento } = getModels();
    const sequelize = getModels().sequelize;

    const haceDosSemanasLocal = new Date(Date.now() - 4 * 60 * 60 * 1000 - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const [cantidad] = await Evento.destroy({
      where: {
        [Op.and]: [
          sequelize.where(sequelize.fn('LEFT', sequelize.col('fechaevento'), 10), Op.lt, haceDosSemanasLocal),
          { estado: 'vencido' }
        ]
      }
    });

    console.log(`🗑️ Cron: ${cantidad} eventos antiguos eliminados`);
  } catch (error) {
    console.error('❌ Error limpiando eventos antiguos:', error.message);
  }
};

const iniciarCronJobs = async () => {
  console.log('🕐 Iniciando cron jobs...');
  
  await marcarEventosVencidos();
  
  cron.schedule('*/30 * * * *', () => {
    // Cada 30 min: marca 'completado' lo ejecutado y 'vencido' lo que no subió informe
    console.log('🔄 Ejecutando cron: marcarEventosVencidos');
    marcarEventosVencidos();
  });
//domingo
  cron.schedule('0 3 * * 0', () => {
    console.log('🔄 Ejecutando cron: limpiarEventosMuyAntiguos');
    limpiarEventosMuyAntiguos();
  });

  console.log('✅ Cron jobs configurados:');
  console.log('   - Completar/vencer eventos ejecutados: cada 30 minutos');
  console.log('   - Limpiar antiguos: Domingos a 03:00');
};

module.exports = { iniciarCronJobs };