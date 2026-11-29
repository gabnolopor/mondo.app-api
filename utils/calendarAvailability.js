const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const { query } = require('../database');

const TIMEZONE = 'Europe/Madrid';
const OPEN_MINUTES = 9 * 60;
const CLOSE_MINUTES = 18 * 60;
const STEP_MINUTES = 15;
const BUFFER_MINUTES = 15;
const DEFAULT_DURATION = 60;
const PENDING_HOLD_MINUTES = 30;

const calendarId = () => (process.env.GOOGLE_CALENDAR_ID || '').trim();

const credentialsPath = () => path.resolve(
    __dirname,
    '..',
    process.env.GOOGLE_APPLICATION_CREDENTIALS || 'hip-weaver-469010-p0-d51cf54377e2.json'
);

let columnsReady;

function ensureBookingCalendarColumns() {
    if (!columnsReady) {
        columnsReady = (async () => {
            const additions = [
                ['duration_minutes', 'INT NULL'],
                ['google_event_id', 'VARCHAR(255) NULL']
            ];
            for (const [name, definition] of additions) {
                try {
                    await query(`ALTER TABLE paid_bookings ADD COLUMN ${name} ${definition}`);
                } catch (error) {
                    if (error.code !== 'ER_DUP_FIELDNAME') {
                        throw error;
                    }
                }
            }
        })().catch((error) => {
            columnsReady = null;
            throw error;
        });
    }
    return columnsReady;
}

function madridToUtc(year, month, day, hour, minute) {
    const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: TIMEZONE,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
    const parts = {};
    for (const part of formatter.formatToParts(new Date(utcGuess))) {
        if (part.type !== 'literal') {
            parts[part.type] = part.value;
        }
    }
    const asUtc = Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        Number(parts.hour),
        Number(parts.minute),
        Number(parts.second)
    );
    return new Date(utcGuess - (asUtc - utcGuess));
}

function formatMadridDateTime(date) {
    const formatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: TIMEZONE,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
    const parts = {};
    for (const part of formatter.formatToParts(date)) {
        if (part.type !== 'literal') {
            parts[part.type] = part.value;
        }
    }
    const hour = parts.hour === '24' ? '00' : parts.hour;
    return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}:${parts.second}`;
}

function parseStoredDate(appointmentDate) {
    const match = String(appointmentDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!match) return null;
    return {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4]),
        minute: Number(match[5])
    };
}

function intervalFromParts(parts, durationMinutes) {
    const start = madridToUtc(parts.year, parts.month, parts.day, parts.hour, parts.minute);
    return {
        start: start.getTime(),
        end: start.getTime() + durationMinutes * 60000
    };
}

function overlaps(a, b) {
    return a.start < b.end && b.start < a.end;
}

function serviceDuration(durationMinutes) {
    return Number(durationMinutes) > 0 ? Number(durationMinutes) : DEFAULT_DURATION;
}

function occupiedDuration(durationMinutes) {
    return serviceDuration(durationMinutes) + BUFFER_MINUTES;
}

function isSunday(dateStr) {
    const [year, month, day] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 0;
}

function getCalendarClient() {
    const keys = JSON.parse(fs.readFileSync(credentialsPath(), 'utf8'));
    const auth = new google.auth.JWT({
        email: keys.client_email,
        key: keys.private_key,
        scopes: ['https://www.googleapis.com/auth/calendar']
    });
    return google.calendar({ version: 'v3', auth });
}

async function loadGoogleIntervals(dateStr) {
    if (!calendarId()) return [];

    const [year, month, day] = dateStr.split('-').map(Number);
    const timeMin = madridToUtc(year, month, day, 0, 0).toISOString();
    const timeMax = madridToUtc(year, month, day + 1, 0, 0).toISOString();

    try {
        const calendar = await getCalendarClient();
        const response = await calendar.freebusy.query({
            requestBody: {
                timeMin,
                timeMax,
                timeZone: TIMEZONE,
                items: [{ id: calendarId() }]
            }
        });
        const calendarData = response.data.calendars?.[calendarId()] || {};
        if (calendarData.errors?.length) {
            console.error('Google Calendar no pudo leer el calendario:', calendarData.errors);
            return [];
        }
        return (calendarData.busy || []).map((slot) => ({
            start: new Date(slot.start).getTime(),
            end: new Date(slot.end).getTime() + BUFFER_MINUTES * 60000
        }));
    } catch (error) {
        console.error('No se pudo consultar la disponibilidad de Google Calendar:', error.message);
        return [];
    }
}

async function loadBookingIntervals(dateStr, excludeId) {
    const dayStart = `${dateStr} 00:00:00`;
    const rows = await query(
        `SELECT id,
                DATE_FORMAT(appointment_date, '%Y-%m-%d %H:%i:%s') AS appointment_date,
                COALESCE(NULLIF(duration_minutes, 0), ?) AS duration_minutes
         FROM paid_bookings
         WHERE appointment_date >= DATE_SUB(?, INTERVAL 1 DAY)
           AND appointment_date < DATE_ADD(?, INTERVAL 1 DAY)
           AND (
                status IN ('paid', 'completed')
                OR (status = 'pending' AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE))
           )
           AND (? IS NULL OR id <> ?)`,
        [DEFAULT_DURATION, dayStart, dayStart, PENDING_HOLD_MINUTES, excludeId || null, excludeId || null]
    );

    return rows.map((row) => {
        const parts = parseStoredDate(row.appointment_date);
        if (!parts) return null;
        return intervalFromParts(parts, occupiedDuration(row.duration_minutes));
    }).filter(Boolean);
}

async function getBusyIntervals(dateStr, excludeId) {
    await ensureBookingCalendarColumns();
    const [bookings, googleBusy] = await Promise.all([
        loadBookingIntervals(dateStr, excludeId),
        loadGoogleIntervals(dateStr)
    ]);
    return [...bookings, ...googleBusy];
}

async function listAvailableTimes(dateStr, durationMinutes) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) {
        const error = new Error('Fecha no válida');
        error.statusCode = 400;
        throw error;
    }
    if (isSunday(dateStr)) {
        return [];
    }

    const duration = serviceDuration(durationMinutes);
    const [year, month, day] = dateStr.split('-').map(Number);
    const busy = await getBusyIntervals(dateStr);
    const now = Date.now();
    const times = [];

    for (let minutes = OPEN_MINUTES; minutes + duration <= CLOSE_MINUTES; minutes += STEP_MINUTES) {
        const hour = Math.floor(minutes / 60);
        const minute = minutes % 60;
        const interval = intervalFromParts({ year, month, day, hour, minute }, occupiedDuration(duration));
        if (interval.start <= now) continue;
        if (busy.some((block) => overlaps(interval, block))) continue;
        times.push(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
    }

    return times;
}

function isBookableStart(parts, durationMinutes) {
    const dateStr = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    if (isSunday(dateStr)) return false;
    const minutes = parts.hour * 60 + parts.minute;
    const duration = serviceDuration(durationMinutes);
    if (minutes < OPEN_MINUTES || minutes + duration > CLOSE_MINUTES) return false;
    return (minutes - OPEN_MINUTES) % STEP_MINUTES === 0;
}

async function assertSlotFree(appointmentDate, durationMinutes, excludeId) {
    const parts = parseStoredDate(appointmentDate);
    if (!parts || !isBookableStart(parts, durationMinutes)) {
        const error = new Error('Esa hora no está disponible.');
        error.statusCode = 409;
        throw error;
    }

    const dateStr = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    const busy = await getBusyIntervals(dateStr, excludeId);
    const interval = intervalFromParts(parts, occupiedDuration(durationMinutes));
    if (interval.start <= Date.now() || busy.some((block) => overlaps(interval, block))) {
        const error = new Error('Esa hora ya está ocupada. Elige otro horario.');
        error.statusCode = 409;
        throw error;
    }
}

async function claimSlot(booking) {
    await ensureBookingCalendarColumns();
    const result = await query(
        `INSERT INTO paid_bookings
         (customer_name, customer_email, customer_phone, service_type, service_id,
          service_variant, appointment_date, total_amount, status,
          extra_selected, extra_label, extra_amount, base_amount, duration_minutes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
        [
            booking.customerName,
            booking.customerEmail,
            booking.customerPhone,
            booking.serviceType,
            booking.serviceId,
            booking.serviceVariant,
            booking.appointmentDate,
            booking.totalAmount,
            booking.extraSelected ? 1 : 0,
            booking.extraLabel,
            booking.extraAmount,
            booking.baseAmount,
            booking.durationMinutes || DEFAULT_DURATION
        ]
    );

    try {
        await assertSlotFree(booking.appointmentDate, booking.durationMinutes, result.insertId);
    } catch (error) {
        await query('DELETE FROM paid_bookings WHERE id = ? AND status = ?', [result.insertId, 'pending']);
        throw error;
    }

    return result.insertId;
}

async function releaseSlot(bookingId) {
    if (!bookingId) return;
    await query('DELETE FROM paid_bookings WHERE id = ? AND status = ?', [bookingId, 'pending']);
}

async function createBookingEvent(row, serviceName) {
    if (!calendarId()) return null;

    const parts = parseStoredDate(row.appointment_date);
    if (!parts) return null;

    const duration = Number(row.duration_minutes) || DEFAULT_DURATION;
    const startUtc = madridToUtc(parts.year, parts.month, parts.day, parts.hour, parts.minute);
    const endUtc = new Date(startUtc.getTime() + duration * 60000);
    const variantLabels = {
        normal: 'Individual',
        pareja: 'Pareja',
        largo: 'Individual largo',
        largoPareja: 'Pareja largo'
    };

    const calendar = await getCalendarClient();
    const response = await calendar.events.insert({
        calendarId: calendarId(),
        requestBody: {
            summary: `Cita: ${serviceName || 'Servicio'} — ${row.customer_name}`,
            description: [
                `Servicio: ${serviceName || row.service_type}`,
                `Variante: ${variantLabels[row.service_variant] || row.service_variant || ''}`,
                `Cliente: ${row.customer_name}`,
                `Email: ${row.customer_email}`,
                `Teléfono: ${row.customer_phone || ''}`,
                `QR: ${row.qr_code || ''}`,
                'Después de la cita hay 15 minutos para preparar la sala.'
            ].join('\n'),
            start: { dateTime: formatMadridDateTime(startUtc), timeZone: TIMEZONE },
            end: { dateTime: formatMadridDateTime(endUtc), timeZone: TIMEZONE }
        }
    });

    return response.data.id || null;
}

async function attachEventToBooking(bookingId, serviceName) {
    const rows = await query(
        `SELECT id, customer_name, customer_email, customer_phone, service_type, service_variant,
                DATE_FORMAT(appointment_date, '%Y-%m-%d %H:%i:%s') AS appointment_date,
                duration_minutes, qr_code, google_event_id
         FROM paid_bookings WHERE id = ?`,
        [bookingId]
    );
    const row = rows[0];
    if (!row || row.google_event_id) return row?.google_event_id || null;

    try {
        const eventId = await createBookingEvent(row, serviceName);
        if (eventId) {
            await query('UPDATE paid_bookings SET google_event_id = ? WHERE id = ?', [eventId, bookingId]);
        }
        return eventId;
    } catch (error) {
        console.error('No se pudo crear la cita en Google Calendar:', error.message);
        return null;
    }
}

async function confirmPaidBooking(bookingId, { stripePaymentId, qrCode, serviceName }) {
    await ensureBookingCalendarColumns();
    const existing = await query('SELECT id, status FROM paid_bookings WHERE id = ?', [bookingId]);
    if (!existing.length) return false;

    if (existing[0].status !== 'paid' && existing[0].status !== 'completed') {
        await query(
            `UPDATE paid_bookings
             SET status = 'paid', stripe_payment_id = ?, qr_code = ?
             WHERE id = ?`,
            [stripePaymentId, qrCode, bookingId]
        );
    }

    await attachEventToBooking(bookingId, serviceName);
    return true;
}

async function deleteBookingEvent(eventId) {
    if (!eventId || !calendarId()) return;
    try {
        const calendar = await getCalendarClient();
        await calendar.events.delete({
            calendarId: calendarId(),
            eventId
        });
    } catch (error) {
        if (error.code !== 404 && error.code !== 410) {
            console.error('No se pudo borrar la cita de Google Calendar:', error.message);
        }
    }
}

module.exports = {
    ensureBookingCalendarColumns,
    listAvailableTimes,
    claimSlot,
    releaseSlot,
    confirmPaidBooking,
    attachEventToBooking,
    deleteBookingEvent,
    DEFAULT_DURATION
};
