const { pool } = require('../database');
const { v4: uuidv4 } = require('uuid');
const { sendBookingConfirmation, sendProductOrderConfirmation, sendProductOrderAlert } = require('./email-controller');
const { normalizeAppointmentDateForStorage } = require('../utils/appointmentDate');
const {
    ensureBookingCalendarColumns,
    listAvailableTimes,
    claimSlot,
    releaseSlot,
    confirmPaidBooking,
    attachEventToBooking,
    deleteBookingEvent,
    DEFAULT_DURATION
} = require('../utils/calendarAvailability');

const PAID_BOOKING_COLUMNS = `
    pb.id, pb.customer_name, pb.customer_email, pb.customer_phone, pb.service_type, pb.service_id,
    pb.service_variant,
    DATE_FORMAT(pb.appointment_date, '%Y-%m-%d %H:%i:%s') AS appointment_date,
    pb.total_amount, pb.stripe_payment_id, pb.qr_code, pb.status,
    pb.extra_selected, pb.extra_label, pb.extra_amount, pb.base_amount, pb.created_at
`;

const getCheckoutRedirectUrl = (pathWithQuery) => {
    const baseUrl = (process.env.CLIENT_URL || '').replace(/\/$/, '');
    return `${baseUrl}${pathWithQuery}`;
};

const queryDb = (sql, params = []) => new Promise((resolve, reject) => {
    pool.query(sql, params, (err, results) => {
        if (err) reject(err);
        else resolve(results);
    });
});

const compactOrderItems = (orderItems) => (orderItems || []).map((item) => ({
    id: item.id,
    name: String(item.name || '').slice(0, 180),
    price: Number(item.price) || 0,
    quantity: Number(item.quantity) || 1,
}));

const parseStoredOrderItems = (value) => {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value);
            return Array.isArray(parsed) ? parsed : [];
        } catch (error) {
            return [];
        }
    }
    return [];
};

const decrementProductStock = async (items) => {
    for (const item of parseStoredOrderItems(items)) {
        const productId = Number(item.id);
        const quantity = Number(item.quantity) || 0;
        if (!productId || quantity <= 0) continue;

        await queryDb(
            'UPDATE products SET stock = GREATEST(stock - ?, 0) WHERE id = ?',
            [quantity, productId]
        );
    }
};

const sendStoredProductEmails = async (order, items, qrCode) => {
    try {
        await sendProductOrderConfirmation({
            customerName: order.customer_name,
            customerEmail: order.customer_email,
            orderItems: items,
            totalAmount: order.total_amount,
            qrCode,
        });
    } catch (emailError) {
        console.error('Error enviando email de confirmación del pedido:', emailError);
    }

    try {
        await sendProductOrderAlert({
            customerName: order.customer_name,
            customerEmail: order.customer_email,
            customerPhone: order.customer_phone,
            customerAddress: order.customer_address,
            orderItems: items,
            subtotal: order.subtotal,
            ivaAmount: order.iva_amount,
            shippingCost: order.shipping_cost,
            totalAmount: order.total_amount,
            qrCode,
            orderId: String(order.id),
        });
    } catch (alertError) {
        console.error('Error enviando alerta del pedido:', alertError);
    }
};

const confirmStoredProductOrder = async (orderId, paymentIntentId) => {
    const rows = await queryDb('SELECT * FROM product_orders WHERE id = ?', [orderId]);
    if (!rows.length) {
        throw new Error(`Pedido ${orderId} no encontrado`);
    }

    const order = rows[0];
    if (order.status !== 'pending') {
        return;
    }

    const qrCode = uuidv4();
    const updateResult = await queryDb(
        `UPDATE product_orders
         SET status = 'paid', stripe_payment_id = ?, qr_code = ?, updated_at = NOW()
         WHERE id = ? AND status = 'pending'`,
        [paymentIntentId, qrCode, orderId]
    );

    if (!updateResult.affectedRows) {
        return;
    }

    const items = parseStoredOrderItems(order.order_items);
    await decrementProductStock(items);
    await sendStoredProductEmails(order, items, qrCode);
};

const resolveServiceName = (serviceType, serviceId, fallbackName) => {
    const fallback = (fallbackName || '').trim();
    if (fallback && !/^\d+$/.test(fallback)) {
        return Promise.resolve(fallback);
    }

    const queries = {
        masaje: 'SELECT nombre_masaje AS name FROM masajes WHERE id_masaje = ?',
        ritual: 'SELECT nombre_ritual AS name FROM rituales WHERE id_ritual = ?',
        facial: 'SELECT nombre_ritualFacial AS name FROM ritual_facial WHERE id_ritualFacial = ?',
    };

    const query = queries[serviceType];
    if (!query || !serviceId) {
        return Promise.resolve(fallback || 'Servicio');
    }

    return new Promise((resolve) => {
        pool.query(query, [serviceId], (err, rows) => {
            if (err || !rows?.length) {
                resolve(fallback || 'Servicio');
                return;
            }
            resolve(rows[0].name || fallback || 'Servicio');
        });
    });
};

const buildBookingEmailData = async ({
    customerName,
    customerEmail,
    customerPhone,
    serviceType,
    serviceId,
    serviceName,
    serviceVariant,
    appointmentDate,
    totalAmount,
}) => {
    const resolvedServiceName = await resolveServiceName(serviceType, serviceId, serviceName);

    return {
        customerName,
        customerEmail,
        customerPhone,
        serviceName: resolvedServiceName,
        serviceVariant,
        appointmentDate,
        totalAmount,
    };
};

// Verificar si Stripe está configurado
let stripe;
let stripeConfigured = false;

try {
    if (!process.env.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY === '') {
        console.warn('⚠️ STRIPE_SECRET_KEY no está configurada. Usando modo de prueba.');
        stripe = null;
        stripeConfigured = false;
    } else {
        stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

        // Verificar que la clave sea válida
        stripe.customers.list({ limit: 1 }).then(() => {
            console.log('✅ Stripe configurado correctamente');
            stripeConfigured = true;
        }).catch((error) => {
            console.warn('⚠️ STRIPE_SECRET_KEY inválida:', error.message);
            console.warn('⚠️ Usando modo de prueba.');
            stripe = null;
            stripeConfigured = false;
        });
    }
} catch (error) {
    console.error('Error inicializando Stripe:', error);
    console.warn('⚠️ Usando modo de prueba debido a error en configuración de Stripe.');
    stripe = null;
    stripeConfigured = false;
}

const paymentsController = {
    getServicePricing(serviceType, serviceId, serviceVariant) {
        return new Promise((resolve, reject) => {
            let query = '';
            let variantColumns = {};

            switch (serviceType) {
                case 'masaje':
                    query = `
                        SELECT
                            precio_masaje,
                            precio_masajePareja,
                            precio_masajeLargo,
                            precio_masajeLargoPareja,
                            duracion_masaje,
                            duracion_masajeLargo,
                            0 AS allows_extra,
                            NULL AS extra_label,
                            0 AS extra_price
                        FROM masajes
                        WHERE id_masaje = ?
                    `;
                    variantColumns = {
                        normal: 'precio_masaje',
                        pareja: 'precio_masajePareja',
                        largo: 'precio_masajeLargo',
                        largoPareja: 'precio_masajeLargoPareja'
                    };
                    break;
                case 'ritual':
                    query = `
                        SELECT
                            precio_ritual,
                            precio_ritualPareja,
                            duracion_ritual,
                            0 AS allows_extra,
                            NULL AS extra_label,
                            0 AS extra_price
                        FROM rituales
                        WHERE id_ritual = ?
                    `;
                    variantColumns = {
                        normal: 'precio_ritual',
                        pareja: 'precio_ritualPareja'
                    };
                    break;
                case 'facial':
                    query = `
                        SELECT
                            precio_ritualFacial,
                            precio_ritualFacialPareja,
                            duracion_ritualFacial,
                            allows_extra,
                            extra_label,
                            extra_price
                        FROM ritual_facial
                        WHERE id_ritualFacial = ?
                    `;
                    variantColumns = {
                        normal: 'precio_ritualFacial',
                        pareja: 'precio_ritualFacialPareja'
                    };
                    break;
                default:
                    return reject(new Error('Tipo de servicio no válido'));
            }

            pool.query(query, [serviceId], (err, results) => {
                if (err) {
                    return reject(err);
                }

                if (!results || results.length === 0) {
                    return reject(new Error('Servicio no encontrado'));
                }

                const service = results[0];
                const priceColumn = variantColumns[serviceVariant];

                if (!priceColumn) {
                    return reject(new Error('Variante de servicio no válida'));
                }

                const baseAmount = Number(service[priceColumn] || 0);

                if (baseAmount <= 0) {
                    return reject(new Error('Precio base no disponible para la variante seleccionada'));
                }

                let durationMinutes = DEFAULT_DURATION;
                if (serviceType === 'masaje') {
                    durationMinutes = (serviceVariant === 'largo' || serviceVariant === 'largoPareja')
                        ? Number(service.duracion_masajeLargo)
                        : Number(service.duracion_masaje);
                } else if (serviceType === 'ritual') {
                    durationMinutes = Number(service.duracion_ritual);
                } else if (serviceType === 'facial') {
                    durationMinutes = Number(service.duracion_ritualFacial);
                }
                if (!durationMinutes || durationMinutes <= 0) {
                    durationMinutes = DEFAULT_DURATION;
                }

                resolve({
                    baseAmount,
                    allowsExtra: Boolean(service.allows_extra),
                    extraLabel: service.extra_label || null,
                    extraPrice: Number(service.extra_price || 0),
                    durationMinutes
                });
            });
        });
    },

    // Función para crear sesión de pago con Stripe
    async createPaymentSession(req, res) {
        const {
            customerName,
            customerEmail,
            customerPhone,
            serviceType,
            serviceId,
            serviceVariant,
            appointmentDate,
            totalAmount,
            extraSelected,
            serviceName
        } = req.body;

        const storedAppointmentDate = normalizeAppointmentDateForStorage(appointmentDate);

        let pricingData;
        let computedTotalAmount;
        let baseAmount;
        let normalizedExtraSelected;
        let extraAmount;
        let extraLabel;

        try {
            pricingData = await paymentsController.getServicePricing(serviceType, serviceId, serviceVariant);
            baseAmount = pricingData.baseAmount;
            normalizedExtraSelected = Boolean(extraSelected) && pricingData.allowsExtra;
            extraAmount = normalizedExtraSelected ? pricingData.extraPrice : 0;
            extraLabel = normalizedExtraSelected ? pricingData.extraLabel : null;
            computedTotalAmount = baseAmount + extraAmount;
        } catch (pricingError) {
            console.error('❌ Error calculando precio del servicio:', pricingError);
            return res.status(400).json({ error: pricingError.message || 'No se pudo calcular el precio del servicio' });
        }

        console.log('🔧 Creando sesión de pago:', {
            customerName,
            serviceName,
            serviceVariant,
            frontendTotalAmount: totalAmount,
            computedTotalAmount,
            baseAmount,
            normalizedExtraSelected,
            extraAmount,
            stripeConfigured
        });

        let bookingId;
        try {
            bookingId = await claimSlot({
                customerName,
                customerEmail,
                customerPhone,
                serviceType,
                serviceId,
                serviceVariant,
                appointmentDate: storedAppointmentDate,
                totalAmount: computedTotalAmount,
                extraSelected: normalizedExtraSelected,
                extraLabel,
                extraAmount,
                baseAmount,
                durationMinutes: pricingData.durationMinutes
            });
        } catch (slotError) {
            console.error('❌ Hora no disponible:', slotError.message);
            return res.status(slotError.statusCode || 500).json({
                error: slotError.message || 'No se pudo reservar la hora'
            });
        }

        const finishTestBooking = async (message) => {
            const qrCode = uuidv4();
            await confirmPaidBooking(bookingId, {
                stripePaymentId: 'pi_test_' + uuidv4().substring(0, 24),
                qrCode,
                serviceName
            });

            try {
                const bookingData = await buildBookingEmailData({
                    customerName,
                    customerEmail,
                    customerPhone,
                    serviceType,
                    serviceId,
                    serviceName,
                    serviceVariant,
                    appointmentDate: storedAppointmentDate,
                    totalAmount: computedTotalAmount,
                });
                await sendBookingConfirmation(bookingData, qrCode);
            } catch (emailError) {
                console.error('❌ Error enviando email (modo prueba):', emailError);
            }

            return res.json({
                sessionId: 'cs_test_' + uuidv4().substring(0, 24),
                testMode: true,
                qrCode,
                message
            });
        };

        if (!stripe || !stripeConfigured) {
            console.log('🔧 Creando sesión de prueba (Stripe no configurado o inválido)');
            try {
                return await finishTestBooking('Reserva creada en modo prueba (Stripe no configurado o inválido)');
            } catch (confirmError) {
                console.error('Error saving test booking:', confirmError);
                await releaseSlot(bookingId);
                return res.status(500).json({ error: 'Error saving test booking' });
            }
        }

        try {
            console.log('🔧 Creando sesión de Stripe real');

            const session = await stripe.checkout.sessions.create({
                payment_method_types: ['card'],
                line_items: [{
                    price_data: {
                        currency: 'eur',
                        product_data: {
                            name: `${serviceName} - ${serviceVariant}`,
                            description: `Cita para ${serviceName} (${serviceVariant}) - ${storedAppointmentDate}`,
                        },
                        unit_amount: Math.round(computedTotalAmount * 100),
                    },
                    quantity: 1,
                }],
                mode: 'payment',
                success_url: getCheckoutRedirectUrl('/payment-success?session_id={CHECKOUT_SESSION_ID}'),
                cancel_url: getCheckoutRedirectUrl('/payment-cancelled'),
                metadata: {
                    customerName,
                    customerEmail,
                    customerPhone,
                    serviceType,
                    serviceId,
                    serviceVariant,
                    appointmentDate: storedAppointmentDate,
                    totalAmount: computedTotalAmount.toString(),
                    baseAmount: baseAmount.toString(),
                    extraSelected: normalizedExtraSelected ? '1' : '0',
                    extraLabel: extraLabel || '',
                    extraAmount: extraAmount.toString(),
                    serviceName,
                    bookingId: String(bookingId),
                    durationMinutes: String(pricingData.durationMinutes)
                }
            });

            console.log('✅ Sesión de Stripe creada:', session.id);

            if (!session.id) {
                throw new Error('No se pudo crear la sesión de Stripe');
            }

            res.json({ sessionId: session.id });
        } catch (error) {
            console.error('Error creating payment session:', error);

            if (error.type === 'StripeAuthenticationError' || error.type === 'StripeInvalidRequestError') {
                console.log('🔧 Fallback a modo prueba debido a error de Stripe');
                try {
                    return await finishTestBooking('Reserva creada en modo prueba (fallback por error de Stripe)');
                } catch (confirmError) {
                    console.error('Error saving test booking:', confirmError);
                    await releaseSlot(bookingId);
                    return res.status(500).json({ error: 'Error saving test booking' });
                }
            }

            await releaseSlot(bookingId);
            res.status(500).json({ error: 'Error creating payment session: ' + error.message });
        }
    },

    // Función para crear pedido de productos
    async createProductOrder(req, res) {
        const {
            customerName,
            customerEmail,
            customerPhone,
            orderItems
        } = req.body;
        const customerAddress = 'Recogida en el centro';
        const shippingCost = 0;
        const ivaAmount = 0;
        const subtotal = (orderItems || []).reduce(
            (sum, item) => sum + (Number(item.price) * Number(item.quantity)),
            0
        );
        const totalAmount = subtotal;

        console.log('🔧 Creando pedido de productos:', {
            customerName,
            subtotal,
            ivaAmount,
            shippingCost,
            totalAmount,
            itemsCount: orderItems.length,
            stripeConfigured
        });

        // Si Stripe no está configurado, crear pedido de prueba
        if (!stripe || !stripeConfigured) {
            console.log('🔧 Creando pedido de prueba (Stripe no configurado)');

            const qrCode = uuidv4();

            const query = `
                INSERT INTO product_orders
                (customer_name, customer_email, customer_phone, customer_address, 
                 subtotal, iva_amount, shipping_cost, total_amount, stripe_payment_id, qr_code, status, order_items)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?)
            `;

            pool.query(query, [
                customerName,
                customerEmail,
                customerPhone,
                customerAddress,
                subtotal,
                ivaAmount,
                shippingCost,
                totalAmount,
                'pi_test_' + uuidv4().substring(0, 24),
                qrCode,
                JSON.stringify(orderItems)
            ], async (err, result) => {
                if (err) {
                    console.error('Error saving test order:', err);
                    return res.status(500).json({ error: 'Error saving order' });
                }

                console.log('✅ Pedido de prueba guardado exitosamente');
                await decrementProductStock(orderItems);

                // Enviar email de confirmación
                try {
                    const orderData = {
                        customerName,
                        customerEmail,
                        orderItems,
                        totalAmount,
                        qrCode
                    };

                    await sendProductOrderConfirmation(orderData);
                    console.log('✅ Email de confirmación enviado (modo prueba)');

                    // Enviar email de alerta a vpp.mondo@gmail.com
                    try {
                        const alertEmailResult = await sendProductOrderAlert({
                            customerName,
                            customerEmail,
                            customerPhone,
                            customerAddress,
                            orderItems,
                            subtotal,
                            ivaAmount,
                            shippingCost,
                            totalAmount,
                            qrCode,
                            orderId: qrCode.substring(0, 8)
                        });

                        if (alertEmailResult.success) {
                            console.log('✅ Email de alerta a vpp.mondo enviado exitosamente (modo prueba)');
                        } else {
                            console.error('❌ Error enviando email de alerta a vpp.mondo (modo prueba):', alertEmailResult.error);
                        }
                    } catch (alertError) {
                        console.error('❌ Error enviando email de alerta a vpp.mondo (modo prueba):', alertError);
                    }
                } catch (emailError) {
                    console.error('❌ Error enviando email (modo prueba):', emailError);
                }

                res.json({
                    sessionId: 'cs_test_' + uuidv4().substring(0, 24),
                    testMode: true,
                    qrCode: qrCode,
                    message: 'Pedido creado en modo prueba'
                });
            });
            return;
        }

        const storedItems = compactOrderItems(orderItems);
        const pendingPaymentId = `pending_${uuidv4()}`;
        let orderId;

        try {
            const insertResult = await queryDb(
                `INSERT INTO product_orders
                 (customer_name, customer_email, customer_phone, customer_address,
                  subtotal, iva_amount, shipping_cost, total_amount, stripe_payment_id, qr_code, status, order_items)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
                [
                    customerName,
                    customerEmail,
                    customerPhone,
                    customerAddress,
                    subtotal,
                    ivaAmount,
                    shippingCost,
                    totalAmount,
                    pendingPaymentId,
                    pendingPaymentId,
                    JSON.stringify(storedItems),
                ]
            );
            orderId = insertResult.insertId;
        } catch (insertError) {
            console.error('Error guardando el pedido pendiente:', insertError);
            return res.status(500).json({ error: 'No se pudo preparar el pedido' });
        }

        try {
            console.log('🔧 Creando sesión de Stripe para productos');

            const session = await stripe.checkout.sessions.create({
                payment_method_types: ['card'],
                line_items: storedItems.map(item => ({
                    price_data: {
                        currency: 'eur',
                        product_data: {
                            name: item.name,
                            description: `Cantidad: ${item.quantity}`,
                        },
                        unit_amount: Math.round(item.price * 100),
                    },
                    quantity: item.quantity,
                })),
                mode: 'payment',
                success_url: getCheckoutRedirectUrl('/payment-success?session_id={CHECKOUT_SESSION_ID}'),
                cancel_url: getCheckoutRedirectUrl('/payment-cancelled'),
                metadata: {
                    orderType: 'product',
                    orderId: String(orderId),
                }
            });

            console.log('✅ Sesión de Stripe creada para productos:', session.id);

            if (!session.id) {
                throw new Error('No se pudo crear la sesión de Stripe');
            }

            res.json({ sessionId: session.id });
        } catch (error) {
            console.error('Error creating product order session:', error);
            try {
                await queryDb('DELETE FROM product_orders WHERE id = ? AND status = ?', [orderId, 'pending']);
            } catch (cleanupError) {
                console.error('Error eliminando pedido pendiente:', cleanupError);
            }
            res.status(500).json({ error: 'No se pudo abrir el pago. Inténtalo de nuevo.' });
        }
    },

    // Función para obtener pedidos de productos
    getProductOrders(req, res) {
        const query = `
            SELECT * FROM product_orders
            WHERE status <> 'pending'
            ORDER BY created_at DESC
        `;
        pool.query(query, (err, results) => {
            if (err) {
                console.error('Error fetching product orders:', err);
                return res.status(500).json({ error: 'Error fetching product orders' });
            }
            res.json(results);
        });
    },
    updateProductOrderStatus(req, res) {
        const { id } = req.params;
        const { status } = req.body;
    
        const validStatuses = ['paid', 'collected', 'cancelled', 'shipped', 'delivered'];
        
        if (!validStatuses.includes(status)) {
            return res.status(400).json({ error: 'Estado no válido' });
        }
    
        const query = 'UPDATE product_orders SET status = ?, updated_at = NOW() WHERE id = ?';
        
        pool.query(query, [status, id], (err, result) => {
            if (err) {
                console.error('Error updating order status:', err);
                return res.status(500).json({ error: 'Error updating order status' });
            }
            
            if (result.affectedRows === 0) {
                return res.status(404).json({ error: 'Order not found' });
            }
            
            console.log('✅ Estado del pedido actualizado exitosamente:', id, 'Nuevo estado:', status);
            res.json({ message: 'Estado del pedido actualizado exitosamente' });
        });
    },
    // Función para rastrear pedido por código QR
    trackOrder(req, res) {
        const { trackingCode } = req.params;

        console.log('🔍 Rastreando pedido con código:', trackingCode);

        const query = `
            SELECT * FROM product_orders 
            WHERE qr_code = ?
        `;

        pool.query(query, [trackingCode], (err, results) => {
            if (err) {
                console.error('Error tracking order:', err);
                return res.status(500).json({ error: 'Error tracking order' });
            }

            if (results.length === 0) {
                console.log('❌ Pedido no encontrado:', trackingCode);
                return res.status(404).json({ error: 'Order not found' });
            }

            console.log('✅ Pedido encontrado:', results[0].id);
            res.json(results[0]);
        });
    },

    async getCheckoutSessionSummary(req, res) {
        const { sessionId } = req.params;

        if (!sessionId) {
            return res.status(400).json({ error: 'sessionId es requerido' });
        }

        if (!stripe || !stripeConfigured) {
            return res.status(503).json({ error: 'Stripe no está configurado en este entorno' });
        }

        try {
            const session = await stripe.checkout.sessions.retrieve(sessionId);

            if (!session || !session.payment_intent) {
                return res.status(404).json({ error: 'Sesión de pago no encontrada' });
            }

            const paymentIntentId = session.payment_intent;

            pool.query(
                `SELECT id, qr_code, status, service_type, service_variant,
                        DATE_FORMAT(appointment_date, '%Y-%m-%d %H:%i:%s') AS appointment_date,
                        total_amount, base_amount, extra_selected, extra_label, extra_amount, created_at
                 FROM paid_bookings
                 WHERE stripe_payment_id = ?
                 ORDER BY created_at DESC
                 LIMIT 1`,
                [paymentIntentId],
                (bookingErr, bookingRows) => {
                    if (bookingErr) {
                        console.error('Error fetching booking summary:', bookingErr);
                        return res.status(500).json({ error: 'Error obteniendo resumen de reserva' });
                    }

                    pool.query(
                        `SELECT id, qr_code, status, total_amount, created_at
                         FROM product_orders
                         WHERE stripe_payment_id = ?
                         ORDER BY created_at DESC
                         LIMIT 1`,
                        [paymentIntentId],
                        (orderErr, orderRows) => {
                            if (orderErr) {
                                console.error('Error fetching order summary:', orderErr);
                                return res.status(500).json({ error: 'Error obteniendo resumen de pedido' });
                            }

                            const booking = bookingRows[0] || null;
                            const order = orderRows[0] || null;

                            res.json({
                                sessionId: session.id,
                                paymentIntentId,
                                customerEmail: session.customer_details?.email || session.metadata?.customerEmail || null,
                                amountTotal: typeof session.amount_total === 'number'
                                    ? session.amount_total / 100
                                    : null,
                                type: order ? 'product' : 'service',
                                booking,
                                order
                            });
                        }
                    );
                }
            );
        } catch (error) {
            console.error('Error retrieving checkout session summary:', error);
            return res.status(500).json({ error: 'No se pudo obtener la información del pago' });
        }
    },




    // Función para manejar webhook de Stripe
    async handleWebhook(req, res) {
        console.log('🔧 Webhook recibido');
        console.log('🔧 Headers:', req.headers);
        console.log('🔧 Body length:', req.body ? req.body.length : 'No body');

        if (!stripe || !stripeConfigured) {
            console.log('🔧 Webhook ignorado (Stripe no configurado)');
            return res.status(200).json({ received: true, testMode: true });
        }

        const sig = req.headers['stripe-signature'];
        console.log('🔧 Stripe signature:', sig ? 'Presente' : 'Ausente');
        
        let event;

        try {
            event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
            console.log('✅ Webhook verificado:', event.type);
            console.log('🔧 Event data:', JSON.stringify(event.data, null, 2));
        } catch (err) {
            console.error('❌ Webhook signature verification failed:', err.message);
            console.error('❌ Webhook secret:', process.env.STRIPE_WEBHOOK_SECRET ? 'Configurado' : 'No configurado');
            return res.status(400).send(`Webhook Error: ${err.message}`);
        }

        if (event.type === 'checkout.session.completed') {
            const session = event.data.object;
            const metadata = session.metadata;

            console.log('✅ Pago completado:', session.id);
            console.log('🔧 Metadata del pago:', metadata);

            // Verificar si es un pedido de productos
            if (metadata.orderType === 'product' && metadata.orderId) {
                try {
                    await confirmStoredProductOrder(metadata.orderId, session.payment_intent);
                } catch (confirmError) {
                    console.error('❌ Error confirmando pedido de paquetes:', confirmError);
                    return res.status(500).json({ error: 'Error saving order' });
                }
            } else if (metadata.orderType === 'product') {
                const qrCode = uuidv4();
                console.log('🔧 QR generado para producto:', qrCode);

                // Consulta explícita que especifica exactamente qué columnas insertar
                const query = `
                    INSERT INTO product_orders
                    (customer_name, customer_email, customer_phone, customer_address,
                     subtotal, iva_amount, shipping_cost, total_amount, 
                     stripe_payment_id, qr_code, status, order_items)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `;

                const queryParams = [
                    metadata.customerName,
                    metadata.customerEmail,
                    metadata.customerPhone,
                    metadata.customerAddress,
                    parseFloat(metadata.subtotal),
                    parseFloat(metadata.ivaAmount),
                    parseFloat(metadata.shippingCost),
                    parseFloat(metadata.totalAmount),
                    session.payment_intent,
                    qrCode,
                    'paid', // status
                    metadata.orderItems
                ];

                console.log('🔧 Guardando pedido de productos con parámetros:', queryParams);
                console.log('🔧 Número de columnas en la consulta:', 12);
                console.log('🔧 Número de parámetros proporcionados:', queryParams.length);
                console.log('🔧 Columnas omitidas (manejadas por MySQL): created_at, updated_at');

                pool.query(query, queryParams, async (err, result) => {
                    if (err) {
                        console.error('❌ Error saving product order:', err);
                        return res.status(500).json({ error: 'Error saving order' });
                    }

                    console.log('✅ Pedido de productos guardado exitosamente en DB');
                    await decrementProductStock(metadata.orderItems);

                    // Enviar email de confirmación para productos
                    try {
                        const orderData = {
                            customerName: metadata.customerName,
                            customerEmail: metadata.customerEmail,
                            orderItems: JSON.parse(metadata.orderItems),
                            totalAmount: metadata.totalAmount,
                            qrCode: qrCode
                        };

                        console.log('📧 Enviando email de confirmación para productos:', orderData);
                        
                        const emailResult = await sendProductOrderConfirmation(orderData);
                        
                        if (emailResult.success) {
                            console.log('✅ Email de confirmación para productos enviado exitosamente');
                        } else {
                            console.error('❌ Error enviando email para productos:', emailResult.error);
                        }

                        // Enviar email de alerta a vpp.mondo@gmail.com
                        try {
                            const alertEmailResult = await sendProductOrderAlert({
                                customerName: metadata.customerName,
                                customerEmail: metadata.customerEmail,
                                customerPhone: metadata.customerPhone,
                                customerAddress: metadata.customerAddress,
                                orderItems: JSON.parse(metadata.orderItems),
                                subtotal: metadata.subtotal,
                                ivaAmount: metadata.ivaAmount,
                                shippingCost: metadata.shippingCost,
                                totalAmount: metadata.totalAmount,
                                qrCode: qrCode,
                                orderId: qrCode.substring(0, 8) // Usar parte del QR como ID del pedido
                            });

                            if (alertEmailResult.success) {
                                console.log('✅ Email de alerta a vpp.mondo enviado exitosamente');
                            } else {
                                console.error('❌ Error enviando email de alerta a vpp.mondo:', alertEmailResult.error);
                            }
                        } catch (alertError) {
                            console.error('❌ Error enviando email de alerta a vpp.mondo:', alertError);
                        }
                    } catch (emailError) {
                        console.error('❌ Error enviando email para productos:', emailError);
                    }
                });
            } else {
                console.log('🔧 Procesando pago de servicio');

                const qrCode = uuidv4();
                const webhookAppointmentDate = normalizeAppointmentDateForStorage(metadata.appointmentDate);
                console.log('🔧 QR generado:', qrCode);

                const sendServiceEmail = async () => {
                    try {
                        const bookingData = await buildBookingEmailData({
                            customerName: metadata.customerName,
                            customerEmail: metadata.customerEmail,
                            customerPhone: metadata.customerPhone,
                            serviceType: metadata.serviceType,
                            serviceId: metadata.serviceId,
                            serviceName: metadata.serviceName,
                            serviceVariant: metadata.serviceVariant,
                            appointmentDate: webhookAppointmentDate,
                            totalAmount: metadata.totalAmount,
                        });

                        const emailResult = await sendBookingConfirmation(bookingData, qrCode);
                        if (emailResult.success) {
                            console.log('✅ Email de confirmación enviado exitosamente');
                        } else {
                            console.error('❌ Error enviando email:', emailResult.error);
                        }
                    } catch (emailError) {
                        console.error('❌ Error enviando email:', emailError);
                    }
                };

                if (metadata.bookingId) {
                    try {
                        const confirmed = await confirmPaidBooking(metadata.bookingId, {
                            stripePaymentId: session.payment_intent,
                            qrCode,
                            serviceName: metadata.serviceName
                        });
                        if (!confirmed) {
                            console.error('❌ Reserva pendiente no encontrada:', metadata.bookingId);
                            return res.status(500).json({ error: 'Error saving booking' });
                        }
                        console.log('✅ Reserva pagada confirmada:', metadata.bookingId);
                        await sendServiceEmail();
                    } catch (confirmError) {
                        console.error('❌ Error confirmando reserva pagada:', confirmError);
                        return res.status(500).json({ error: 'Error saving booking' });
                    }
                } else {
                    const query = `
                        INSERT INTO paid_bookings
                        (customer_name, customer_email, customer_phone, service_type, service_id,
                         service_variant, appointment_date, total_amount, stripe_payment_id, qr_code, status,
                         extra_selected, extra_label, extra_amount, base_amount, duration_minutes)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?)
                    `;

                    const queryParams = [
                        metadata.customerName,
                        metadata.customerEmail,
                        metadata.customerPhone,
                        metadata.serviceType,
                        metadata.serviceId,
                        metadata.serviceVariant,
                        webhookAppointmentDate,
                        metadata.totalAmount,
                        session.payment_intent,
                        qrCode,
                        metadata.extraSelected === '1' ? 1 : 0,
                        metadata.extraLabel || null,
                        parseFloat(metadata.extraAmount || 0),
                        parseFloat(metadata.baseAmount || metadata.totalAmount || 0),
                        parseInt(metadata.durationMinutes, 10) || DEFAULT_DURATION
                    ];

                    pool.query(query, queryParams, async (err, result) => {
                        if (err) {
                            console.error('❌ Error saving paid booking:', err);
                            return;
                        }

                        console.log('✅ Reserva pagada guardada exitosamente en DB');
                        await attachEventToBooking(result.insertId, metadata.serviceName);
                        await sendServiceEmail();
                    });
                }
            }
        } else {
            console.log('🔧 Webhook ignorado (tipo no manejado):', event.type);
        }

        res.json({ received: true });
    },

    // Función para obtener reservas pagadas
    getPaidBookings(req, res) {
        const query = `
            SELECT ${PAID_BOOKING_COLUMNS},
                   CASE
                       WHEN pb.service_type = 'masaje' THEN m.nombre_masaje
                       WHEN pb.service_type = 'ritual' THEN r.nombre_ritual
                       WHEN pb.service_type = 'facial' THEN f.nombre_ritualFacial
                   END as service_name
            FROM paid_bookings pb
            LEFT JOIN masajes m ON pb.service_type = 'masaje' AND pb.service_id = m.id_masaje
            LEFT JOIN rituales r ON pb.service_type = 'ritual' AND pb.service_id = r.id_ritual
            LEFT JOIN ritual_facial f ON pb.service_type = 'facial' AND pb.service_id = f.id_ritualFacial
            WHERE pb.status <> 'pending'
            ORDER BY pb.created_at DESC
        `;

        pool.query(query, (err, results) => {
            if (err) {
                console.error('Error fetching paid bookings:', err);
                return res.status(500).json({ error: 'Error fetching bookings' });
            }
            res.json(results);
        });
    },

    async deletePaidBooking(req, res) {
        const { id } = req.params;

        try {
            await ensureBookingCalendarColumns();
        } catch (columnError) {
            console.error('Error preparando columnas de calendario:', columnError);
            return res.status(500).json({ error: 'Error deleting booking' });
        }

        pool.query('SELECT google_event_id FROM paid_bookings WHERE id = ?', [id], (err, rows) => {
            if (err) {
                console.error('Error deleting paid booking:', err);
                return res.status(500).json({ error: 'Error deleting booking' });
            }

            if (!rows || rows.length === 0) {
                return res.status(404).json({ error: 'Booking not found' });
            }

            const eventId = rows[0].google_event_id;
            pool.query('DELETE FROM paid_bookings WHERE id = ?', [id], async (deleteErr, result) => {
                if (deleteErr) {
                    console.error('Error deleting paid booking:', deleteErr);
                    return res.status(500).json({ error: 'Error deleting booking' });
                }

                if (result.affectedRows === 0) {
                    return res.status(404).json({ error: 'Booking not found' });
                }

                await deleteBookingEvent(eventId);
                console.log(`✅ Paid booking with ID ${id} deleted successfully`);
                res.json({
                    success: true,
                    message: 'Booking deleted successfully',
                    deletedId: id
                });
            });
        });
    },

    async getAvailability(req, res) {
        const { date, serviceType, serviceId, serviceVariant } = req.query;

        if (!date || !serviceType || !serviceId || !serviceVariant) {
            return res.status(400).json({ error: 'Faltan datos para calcular la disponibilidad' });
        }

        try {
            const pricing = await paymentsController.getServicePricing(serviceType, serviceId, serviceVariant);
            const times = await listAvailableTimes(date, pricing.durationMinutes);
            res.json({
                times,
                durationMinutes: pricing.durationMinutes
            });
        } catch (error) {
            console.error('Error calculando disponibilidad:', error);
            res.status(error.statusCode || 400).json({
                error: error.message || 'No se pudo calcular la disponibilidad'
            });
        }
    },

    // Función para validar QR
    validateQR(req, res) {
        const { qrCode } = req.params;

        console.log('🔧 Validando QR:', qrCode);

        const query = `
            SELECT ${PAID_BOOKING_COLUMNS},
                   CASE
                       WHEN pb.service_type = 'masaje' THEN m.nombre_masaje
                       WHEN pb.service_type = 'ritual' THEN r.nombre_ritual
                       WHEN pb.service_type = 'facial' THEN f.nombre_ritualFacial
                   END as service_name
            FROM paid_bookings pb
            LEFT JOIN masajes m ON pb.service_type = 'masaje' AND pb.service_id = m.id_masaje
            LEFT JOIN rituales r ON pb.service_type = 'ritual' AND pb.service_id = r.id_ritual
            LEFT JOIN ritual_facial f ON pb.service_type = 'facial' AND pb.service_id = f.id_ritualFacial
            WHERE pb.qr_code = ? AND pb.status = 'paid'
        `;

        pool.query(query, [qrCode], (err, results) => {
            if (err) {
                console.error('Error validating QR:', err);
                return res.status(500).json({ error: 'Error validating QR' });
            }

            if (results.length === 0) {
                const orderQuery = `
                    SELECT id, customer_name, customer_email, customer_phone,
                           total_amount, status, order_items, qr_code
                    FROM product_orders
                    WHERE qr_code = ? AND status = 'paid'
                `;

                return pool.query(orderQuery, [qrCode], (orderErr, orders) => {
                    if (orderErr) {
                        console.error('Error validating package QR:', orderErr);
                        return res.status(500).json({ error: 'Error validating QR' });
                    }

                    if (orders.length === 0) {
                        console.log('❌ QR no válido:', qrCode);
                        return res.status(404).json({ error: 'QR no válido o ya utilizado' });
                    }

                    const updateOrderQuery = `
                        UPDATE product_orders
                        SET status = 'collected', updated_at = NOW()
                        WHERE qr_code = ? AND status = 'paid'
                    `;

                    pool.query(updateOrderQuery, [qrCode], (updateErr) => {
                        if (updateErr) {
                            console.error('Error updating package order status:', updateErr);
                            return res.status(500).json({ error: 'Error validating QR' });
                        }

                        let items = orders[0].order_items;
                        if (typeof items === 'string') {
                            try {
                                items = JSON.parse(items);
                            } catch (parseError) {
                                items = [];
                            }
                        }
                        if (!Array.isArray(items)) {
                            items = [];
                        }

                        console.log('✅ QR de paquete válido:', qrCode);
                        res.json({
                            valid: true,
                            type: 'package',
                            order: {
                                ...orders[0],
                                status: 'collected',
                                order_items: items
                            },
                            message: 'QR válido - Pedido recogido'
                        });
                    });
                });
            }

            console.log('✅ QR válido:', qrCode);

            // Marcar como completado
            const updateQuery = 'UPDATE paid_bookings SET status = "completed" WHERE qr_code = ?';
            pool.query(updateQuery, [qrCode], (updateErr) => {
                if (updateErr) {
                    console.error('Error updating booking status:', updateErr);
                }
            });

            res.json({
                valid: true,
                booking: results[0],
                message: 'QR válido - Reserva completada'
            });
        });
    }
};

module.exports = paymentsController; 