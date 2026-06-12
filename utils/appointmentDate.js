const MONTHS_ES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];
const WEEKDAYS_ES = [
  'domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'
];

/** Parsea fecha/hora de cita como hora de pared (sin zona horaria). */
function parseAppointmentParts(appointmentDate) {
  if (!appointmentDate) return null;
  const m = String(appointmentDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: m[4],
    minute: m[5]
  };
}

/** Formato MySQL DATETIME: la hora elegida es la hora en España (negocio). */
function normalizeAppointmentDateForStorage(appointmentDate) {
  const p = parseAppointmentParts(appointmentDate);
  if (!p) return appointmentDate;
  const pad = (n) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${p.hour}:${p.minute}:00`;
}

function formatAppointmentForEmail(appointmentDate) {
  const p = parseAppointmentParts(appointmentDate);
  if (!p) {
    return new Date(appointmentDate).toLocaleString('es-ES', {
      timeZone: 'Europe/Madrid',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
  const d = new Date(p.year, p.month - 1, p.day);
  const weekday = WEEKDAYS_ES[d.getDay()];
  const monthName = MONTHS_ES[p.month - 1];
  return `${weekday}, ${p.day} de ${monthName} de ${p.year}, ${p.hour}:${p.minute}`;
}

function formatAppointmentDateOnly(appointmentDate) {
  const p = parseAppointmentParts(appointmentDate);
  if (!p) {
    return new Date(appointmentDate).toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid' });
  }
  return new Date(p.year, p.month - 1, p.day).toLocaleDateString('es-ES');
}

function formatAppointmentTimeOnly(appointmentDate) {
  const p = parseAppointmentParts(appointmentDate);
  if (!p) {
    return new Date(appointmentDate).toLocaleTimeString('es-ES', {
      timeZone: 'Europe/Madrid',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
  return `${p.hour}:${p.minute}`;
}

module.exports = {
  parseAppointmentParts,
  normalizeAppointmentDateForStorage,
  formatAppointmentForEmail,
  formatAppointmentDateOnly,
  formatAppointmentTimeOnly
};
