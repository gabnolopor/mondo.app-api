const nodemailer = require("nodemailer");

const QRcode = require("qrcode");

// Configurar el transporter de Nodemailer
const createTransporter = () => {
  // Verificar si las variables de entorno están configuradas
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    console.warn("⚠️ Variables de entorno de email no configuradas:");
    console.warn(
      "   EMAIL_USER:",
      process.env.EMAIL_USER ? "Configurado" : "No configurado"
    );
    console.warn(
      "   EMAIL_PASS:",
      process.env.EMAIL_PASS ? "Configurado" : "No configurado"
    );
    return null;
  }

  console.log(
    "✅ Configurando transporter de email con:",
    process.env.EMAIL_USER
  );

  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
  });
};

const {
  formatAppointmentForEmail,
  formatAppointmentDateOnly,
  formatAppointmentTimeOnly,
} = require("../utils/appointmentDate");

const SERVICE_VARIANT_LABELS = {
  normal: "Individual",
  pareja: "Pareja",
  largo: "Individual Largo",
  largoPareja: "Pareja Largo",
};

const formatServiceVariant = (variant) => {
  if (!variant) return "";
  return SERVICE_VARIANT_LABELS[variant] || variant;
};

const formatServiceDisplay = (serviceName, serviceVariant) => {
  const variantLabel = formatServiceVariant(serviceVariant);
  if (!serviceName) return variantLabel || "Servicio";
  if (!variantLabel) return serviceName;
  return `${serviceName} (${variantLabel})`;
};

const MONDO_EMAIL = {
  malva: "#6E8598",
  eggshell: "#FAFAF8",
  warm: "#F5F5F3",
  border: "#DDDDDB",
  text: "#333333",
  textMuted: "#666666",
  accent: "#A0C2C5",
  malvaPale: "rgba(110, 133, 152, 0.12)",
};

const getInternalEmailStyles = () => `
  body {
    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
    line-height: 1.6;
    color: ${MONDO_EMAIL.text};
    max-width: 600px;
    margin: 0 auto;
    padding: 20px;
    background-color: ${MONDO_EMAIL.warm};
  }
  .container {
    background-color: #FFFFFF;
    border-radius: 10px;
    padding: 30px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
  }
  .header {
    text-align: center;
    margin-bottom: 30px;
    padding-bottom: 20px;
    border-bottom: 2px solid ${MONDO_EMAIL.malvaPale};
    color: ${MONDO_EMAIL.malva};
  }
  .logo {
    font-size: 2.5em;
    font-weight: bold;
    margin-bottom: 10px;
    letter-spacing: 0.05em;
  }
  .info-box {
    background-color: ${MONDO_EMAIL.eggshell};
    border-radius: 8px;
    padding: 20px;
    margin: 20px 0;
    border: 1px solid ${MONDO_EMAIL.border};
  }
  .detail-row {
    display: flex;
    justify-content: space-between;
    margin: 10px 0;
    padding: 8px 0;
    border-bottom: 1px solid ${MONDO_EMAIL.border};
  }
  .detail-label {
    font-weight: bold;
    color: ${MONDO_EMAIL.textMuted};
  }
  .detail-value {
    color: ${MONDO_EMAIL.text};
  }
  .highlight-box {
    background-color: ${MONDO_EMAIL.malvaPale};
    border-radius: 8px;
    padding: 20px;
    margin: 20px 0;
    border-left: 4px solid ${MONDO_EMAIL.malva};
  }
  .contact-box {
    background-color: ${MONDO_EMAIL.eggshell};
    border-radius: 8px;
    padding: 15px;
    margin: 20px 0;
    border: 1px solid ${MONDO_EMAIL.accent};
  }
  .footer {
    text-align: center;
    margin-top: 30px;
    padding-top: 20px;
    border-top: 1px solid ${MONDO_EMAIL.border};
    color: ${MONDO_EMAIL.textMuted};
    font-size: 0.9em;
  }
`;

const generateBookingAlertHTML = (bookingData) => {
  const {
    customerName,
    serviceName,
    serviceVariant,
    appointmentDate,
    customerPhone,
    customerEmail,
    totalAmount,
  } = bookingData;

  const amountLine =
    totalAmount != null
      ? `<div class="detail-row" style="border-bottom: none;">
        <span class="detail-label">Total pagado:</span>
        <span class="detail-value">€${totalAmount}</span>
      </div>`
      : "";

  return `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Nueva Cita - MONDO</title>
      <style>${getInternalEmailStyles()}</style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <div class="logo">MONDO</div>
          <h2>Nueva cita pagada</h2>
        </div>

        <p>Hola Wendy,</p>
        <p>Tienes una nueva cita confirmada:</p>

        <div class="info-box">
          <div class="detail-row">
            <span class="detail-label">Nombre:</span>
            <span class="detail-value">${customerName}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">Servicio:</span>
            <span class="detail-value">${formatServiceDisplay(serviceName, serviceVariant)}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">Fecha:</span>
            <span class="detail-value">${formatAppointmentDateOnly(appointmentDate)}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">Hora:</span>
            <span class="detail-value">${formatAppointmentTimeOnly(appointmentDate)}</span>
          </div>
          ${amountLine}
        </div>

        <div class="contact-box">
          <p><strong>Contacto del cliente</strong></p>
          <p>Email: <a href="mailto:${customerEmail}" style="color: ${MONDO_EMAIL.malva};">${customerEmail}</a></p>
          <p>Teléfono: <a href="tel:${customerPhone}" style="color: ${MONDO_EMAIL.malva};">${customerPhone}</a></p>
        </div>

        <div class="footer">
          <p>Alerta automática desde la web de MONDO</p>
          <p>© ${new Date().getFullYear()} MONDO</p>
        </div>
      </div>
    </body>
    </html>
  `;
};

// Función para generar el HTML del email
const generateEmailHTML = async (bookingData, qrCode) => {
  const {
    customerName,
    serviceName,
    serviceVariant,
    appointmentDate,
    totalAmount,
  } = bookingData;

  const formattedDate = formatAppointmentForEmail(appointmentDate);

  // Generar QR gráfico
  let qrImageData = "";
  try {
    qrImageData = await QRcode.toDataURL(qrCode, {
      width: 200,
      margin: 2,
      color: {
        dark: "#B898B0",
        light: "#FFFFFF",
      },
    });
  } catch (error) {
    console.error("Error generating QR code:", error);
    // Fallback a texto si falla la generación del QR
    qrImageData = "";
  }

  return `
        <!DOCTYPE html>
        <html lang="es">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Confirmación de Reserva - MONDO</title>
            <style>
                body {
                    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
                    line-height: 1.6;
                    color: #333;
                    max-width: 600px;
                    margin: 0 auto;
                    padding: 20px;
                    background-color: #f9f9f9;
                }
                .container {
                    background-color: white;
                    border-radius: 10px;
                    padding: 30px;
                    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
                }
                .header {
                    text-align: center;
                    margin-bottom: 30px;
                    color: #B898B0;
                }
                .logo {
                    font-size: 2.5em;
                    font-weight: bold;
                    margin-bottom: 10px;
                }
                .booking-details {
                    background-color: #f8f9fa;
                    border-radius: 8px;
                    padding: 20px;
                    margin: 20px 0;
                }
                .detail-row {
                    display: flex;
                    justify-content: space-between;
                    margin: 10px 0;
                    padding: 8px 0;
                    border-bottom: 1px solid #eee;
                }
                .detail-label {
                    font-weight: bold;
                    color: #666;
                }
                .detail-value {
                    color: #333;
                }
                .qr-section {
                    text-align: center;
                    margin: 30px 0;
                    padding: 20px;
                    background-color: #fff3cd;
                    border-radius: 8px;
                    border: 2px solid #ffc107;
                }
                .qr-code {
                    font-family: monospace;
                    font-size: 1.2em;
                    background-color: #f8f9fa;
                    padding: 15px;
                    border-radius: 5px;
                    margin: 10px 0;
                    word-break: break-all;
                }
                .qr-image {
                    margin: 20px 0;
                    padding: 20px;
                    background-color: white;
                    border-radius: 10px;
                    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
                }
                .important {
                    background-color: #d1ecf1;
                    border: 1px solid #bee5eb;
                    border-radius: 5px;
                    padding: 15px;
                    margin: 20px 0;
                }
                .footer {
                    text-align: center;
                    margin-top: 30px;
                    padding-top: 20px;
                    border-top: 1px solid #eee;
                    color: #666;
                    font-size: 0.9em;
                }
                .contact-info {
                    background-color: #e2e3e5;
                    border-radius: 5px;
                    padding: 15px;
                    margin: 20px 0;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <div class="logo">MONDO</div>
                    <h2>✅ Confirmación de Reserva</h2>
                </div>

                <p>Hola <strong>${customerName}</strong>,</p>
                
                <p>Tu reserva ha sido confirmada y pagada exitosamente. Aquí tienes todos los detalles:</p>

                <div class="booking-details">
                    <div class="detail-row">
                        <span class="detail-label">Servicio:</span>
                        <span class="detail-value">${formatServiceDisplay(serviceName, serviceVariant)}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Fecha y Hora:</span>
                        <span class="detail-value">${formattedDate}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Total Pagado:</span>
                        <span class="detail-value">€${totalAmount}</span>
                    </div>
                </div>

                <div class="qr-section">
                    <h3>�� Tu Código QR</h3>
                    <p>Presenta este código QR en el local para canjear tu servicio:</p>
                    
                    ${
                      qrImageData
                        ? `
                        <div class="qr-image">
                            <img src="${qrImageData}" alt="Código QR" style="max-width: 200px; height: auto;" />
                        </div>
                    `
                        : `
                        <div class="qr-code">${qrCode}</div>
                    `
                    }
                    
                    <p><strong>⚠️ Importante:</strong> Este código es único y solo se puede usar una vez.</p>
                </div>

                <div class="important">
                    <h4>�� Instrucciones:</h4>
                    <ul>
                        <li>Llega 10 minutos antes de tu cita</li>
                        <li>Presenta este email o el código QR</li>
                        <li>El código se invalidará después de su uso</li>
                        <li>No compartas este código con nadie</li>
                    </ul>
                </div>

                <div class="contact-info">
                    <h4>📍 Ubicación:</h4>
                    <p>Doctor Caro Romero #7</p>
                    <h4>📞 Contacto: +34 603132929</h4>
                    <p>WhatsApp: <a href="https://wa.me/34603132929">+34 603 132 929</a></p>
                    <p>Email: <a href="mailto:vpp.mondo@gmail.com">vpp.mondo@gmail.com</a></p>
                </div>

                <div class="footer">
                    <p>Gracias por elegir MONDO</p>
                    <p>Para cualquier consulta, no dudes en contactarnos</p>
                    <p>© ${new Date().getFullYear()} MONDO - Todos los derechos reservados</p>
                </div>  
            </div>
        </body>
        </html>
    `;
};

// Función para generar el HTML del email de productos
const generateProductOrderHTML = async (orderData) => {
  const { customerName, orderItems, totalAmount, qrCode } = orderData;

  let qrImageData = "";
  try {
    qrImageData = await QRcode.toDataURL(qrCode, {
      width: 200,
      margin: 2,
      color: {
        dark: "#B898B0",
        light: "#FFFFFF",
      },
    });
  } catch (error) {
    console.error("Error generating QR code:", error);
    qrImageData = "";
  }

  const itemsHTML = orderItems
    .map(
      (item) => `
        <div class="detail-row">
            <span class="detail-label">${item.name}</span>
            <span class="detail-value">${item.quantity} x €${Number(item.price).toFixed(2)}</span>
        </div>
    `
    )
    .join("");

  return `
        <!DOCTYPE html>
        <html lang="es">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Confirmación de Pedido - MONDO</title>
            <style>
                body {
                    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
                    line-height: 1.6;
                    color: #333;
                    max-width: 600px;
                    margin: 0 auto;
                    padding: 20px;
                    background-color: #f9f9f9;
                }
                .container {
                    background-color: white;
                    border-radius: 10px;
                    padding: 30px;
                    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
                }
                .header {
                    text-align: center;
                    margin-bottom: 30px;
                    color: #B898B0;
                }
                .logo {
                    font-size: 2.5em;
                    font-weight: bold;
                    margin-bottom: 10px;
                }
                .order-details {
                    background-color: #f8f9fa;
                    border-radius: 8px;
                    padding: 20px;
                    margin: 20px 0;
                }
                .detail-row {
                    display: flex;
                    justify-content: space-between;
                    margin: 10px 0;
                    padding: 8px 0;
                    border-bottom: 1px solid #eee;
                }
                .detail-label {
                    font-weight: bold;
                    color: #666;
                }
                .detail-value {
                    color: #333;
                }
                .total-section {
                    background-color: #e3f2fd;
                    border-radius: 8px;
                    padding: 20px;
                    margin: 20px 0;
                    text-align: center;
                }
                .total-amount {
                    font-size: 1.5em;
                    font-weight: bold;
                    color: #1976d2;
                }
                .qr-section {
                    text-align: center;
                    margin: 30px 0;
                    padding: 20px;
                    background-color: #fff3cd;
                    border-radius: 8px;
                    border: 2px solid #ffc107;
                }
                .qr-code {
                    font-family: monospace;
                    font-size: 1.2em;
                    background-color: #fff;
                    padding: 10px;
                    border-radius: 5px;
                    border: 1px solid #ddd;
                    display: inline-block;
                    margin: 10px 0;
                }
                .contact-info {
                    background-color: #f8f9fa;
                    border-radius: 8px;
                    padding: 20px;
                    margin: 20px 0;
                    text-align: center;
                }
                .footer {
                    text-align: center;
                    margin-top: 30px;
                    padding-top: 20px;
                    border-top: 1px solid #eee;
                    color: #666;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <div class="logo">MONDO</div>
                    <h1>✅ Pedido Confirmado</h1>
                </div>

                <p>Hola <strong>${customerName}</strong>,</p>
                <p>Tu pedido ha sido confirmado y pagado. El importe es el precio final del paquete.</p>

                <div class="order-details">
                    <h3>Paquetes del pedido:</h3>
                    ${itemsHTML}
                </div>

                <div class="total-section">
                    <h3>Total del pedido:</h3>
                    <div class="total-amount">€${totalAmount}</div>
                </div>

                <div style="text-align:center;margin:30px 0;padding:20px;background-color:#fff3cd;border-radius:8px;border:2px solid #ffc107;">
                    <h3>Tu código QR</h3>
                    <p>Presenta este código en el centro para recoger tu pedido:</p>
                    ${
                      qrImageData
                        ? `<div style="margin:20px 0;padding:20px;background-color:white;border-radius:10px;"><img src="${qrImageData}" alt="Código QR" style="max-width:200px;height:auto;" /></div>`
                        : `<div style="font-family:monospace;font-size:1.2em;background:#f8f9fa;padding:15px;border-radius:5px;word-break:break-all;">${qrCode}</div>`
                    }
                    <p><strong>Importante:</strong> este código es único y solo se puede canjear una vez.</p>
                </div>

                <div class="contact-info">
                    <h3>Recogida en el centro</h3>
                    <p>Doctor Caro Romero 7</p>
                    <p>Enseña el QR del email para que podamos escanearlo.</p>
                </div>

                <div class="contact-info">
                    <h3>📞 Información de Contacto</h3>
                    <p>Si tienes alguna pregunta sobre tu pedido:</p>
                    <p>Email: <a href="mailto:vpp.mondo@gmail.com">vpp.mondo@gmail.com</a></p>
                    <p>WhatsApp: <a href="https://wa.me/34603132929">+34 603 132 929</a></p>
                </div>

                <div class="footer">
                    <p>Gracias por tu compra en MONDO</p>
                    <p>Para cualquier consulta, no dudes en contactarnos</p>
                    <p>© ${new Date().getFullYear()} MONDO - Todos los derechos reservados</p>
                </div>  
            </div>
        </body>
        </html>
    `;
};

// Función para generar HTML del email de alerta de pedido de productos
const generateProductOrderAlertHTML = (orderData) => {
  const { 
    customerName, 
    customerEmail, 
    customerPhone, 
    orderItems, 
    subtotal, 
    totalAmount
  } = orderData;

  const itemsHTML = orderItems
    .map(
      (item) => `
        <tr>
            <td style="padding: 8px; border-bottom: 1px solid #eee;">
                <strong>${item.name}</strong><br>
                <small>Cantidad: ${item.quantity} x €${item.price}</small>
            </td>
            <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: right;">
                €${(item.price * item.quantity).toFixed(2)}
            </td>
        </tr>
    `
    )
    .join("");

  return `
        <!DOCTYPE html>
        <html lang="es">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Nuevo pedido de paquetes - MONDO</title>
            <style>
                ${getInternalEmailStyles()}
                .alert-badge {
                    background-color: ${MONDO_EMAIL.malva};
                    color: white;
                    padding: 5px 15px;
                    border-radius: 20px;
                    font-size: 0.9em;
                    display: inline-block;
                    margin-bottom: 20px;
                }
                .products-table {
                    width: 100%;
                    border-collapse: collapse;
                    margin: 20px 0;
                }
                .products-table th,
                .products-table td {
                    padding: 8px;
                    text-align: left;
                    border-bottom: 1px solid ${MONDO_EMAIL.border};
                }
                .products-table th {
                    background-color: ${MONDO_EMAIL.eggshell};
                    font-weight: bold;
                    color: ${MONDO_EMAIL.malva};
                }
                .total-section {
                    background-color: ${MONDO_EMAIL.malvaPale};
                    border-radius: 8px;
                    padding: 20px;
                    margin: 20px 0;
                    text-align: center;
                    border: 1px solid ${MONDO_EMAIL.border};
                }
                .total-amount {
                    font-size: 1.5em;
                    font-weight: bold;
                    color: ${MONDO_EMAIL.malva};
                }
                .qr-section {
                    text-align: center;
                    margin: 20px 0;
                    padding: 15px;
                    background-color: ${MONDO_EMAIL.eggshell};
                    border-radius: 8px;
                    border: 2px solid ${MONDO_EMAIL.accent};
                }
                .qr-code {
                    font-family: monospace;
                    font-size: 1.1em;
                    background-color: #FFFFFF;
                    padding: 10px;
                    border-radius: 5px;
                    border: 1px solid ${MONDO_EMAIL.border};
                    display: inline-block;
                    margin: 10px 0;
                }
                .contact-info {
                    text-align: center;
                }
                a { color: ${MONDO_EMAIL.malva}; }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <div class="logo">MONDO</div>
                    <h2>Nuevo pedido de paquetes</h2>
                    <div class="alert-badge">✅ PAGADO</div>
                </div>

                <div class="info-box">
                    <h3 style="color: ${MONDO_EMAIL.malva};">👤 Información del Cliente</h3>
                    <div class="detail-row">
                        <span class="detail-label">Nombre:</span>
                        <span class="detail-value">${customerName}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Email:</span>
                        <span class="detail-value">${customerEmail}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Teléfono:</span>
                        <span class="detail-value">${customerPhone}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Entrega:</span>
                        <span class="detail-value">Recogida en el centro</span>
                    </div>
                </div>

                <div class="products-section">
                    <h3>Paquetes del pedido</h3>
                    <table class="products-table">
                        <thead>
                            <tr>
                                <th>Paquete</th>
                                <th style="text-align: right;">Precio</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${itemsHTML}
                        </tbody>
                    </table>
                </div>

                <div class="total-section">
                    <h3>💰 Desglose del Pedido</h3>
                    <div class="detail-row">
                        <span class="detail-label">Subtotal:</span>
                        <span class="detail-value">€${parseFloat(subtotal).toFixed(2)}</span>
                    </div>
                    <div class="detail-row" style="border-bottom: none; font-weight: bold;">
                        <span class="detail-label">Total:</span>
                        <span class="detail-value total-amount">€${parseFloat(totalAmount).toFixed(2)}</span>
                    </div>
                </div>

                <div class="contact-info">
                    <h3>📱 Contacto Directo del Cliente</h3>
                    <p><strong>Email:</strong> <a href="mailto:${customerEmail}">${customerEmail}</a></p>
                    <p><strong>Teléfono:</strong> <a href="tel:${customerPhone}">${customerPhone}</a></p>
                    <p><strong>WhatsApp:</strong> <a href="https://wa.me/${customerPhone.replace(/\D/g, '')}">${customerPhone}</a></p>
                </div>

                <div class="footer">
                    <p>Este pedido fue procesado automáticamente desde la web</p>
                    <p>© ${new Date().getFullYear()} MONDO - Todos los derechos reservados</p>
                </div>
            </div>
        </body>
        </html>
    `;
};

// Función para enviar email de alerta de pedido de productos a vpp.mondo
const sendProductOrderAlert = async (orderData) => {
  try {
    console.log(
      "📧 Enviando email de alerta de pedido de productos a vpp.mondo@gmail.com"
    );

    const transporter = createTransporter();

    if (!transporter) {
      console.error("❌ No se pudo crear el transporter de email");
      return { success: false, error: "Email no configurado" };
    }

    const mailOptions = {
      from: `"MONDO" <${process.env.EMAIL_USER}>`,
      to: "vpp.mondo@gmail.com",
      subject: `Nuevo pedido de paquetes - ${orderData.customerName}`,
      html: generateProductOrderAlertHTML(orderData),
    };

    console.log("📧 Enviando email de alerta con opciones:", {
      to: mailOptions.to,
      subject: mailOptions.subject,
      from: mailOptions.from,
    });

    const info = await transporter.sendMail(mailOptions);
    console.log(
      "✅ Email de alerta de pedido de productos enviado exitosamente:",
      info.messageId
    );
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(
      "❌ Error enviando email de alerta de pedido de productos:",
      error
    );
    console.error("❌ Detalles del error:", {
      message: error.message,
      code: error.code,
      command: error.command,
    });
    return { success: false, error: error.message };
  }
};

// Función para generar HTML del email de contacto
const generateContactHTML = (data) => {
  const { name, email, phone, message, serviceName, service } = data;

  const resolvedServiceName =
    serviceName ||
    (service && !/^\d+$/.test(String(service).trim()) ? service : null) ||
    "(No especificado)";

  return `
        <!DOCTYPE html>
        <html lang="es">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Nueva Consulta de Contacto - MONDO</title>
            <style>${getInternalEmailStyles()}</style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <div class="logo">MONDO</div>
                    <h2>📧 Nueva Consulta de Contacto</h2>
                </div>

                <div class="info-box">
                    <h3 style="color: ${MONDO_EMAIL.malva};">👤 Información del Cliente</h3>
                    <div class="detail-row">
                        <span class="detail-label">Nombre:</span>
                        <span class="detail-value">${name}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Email:</span>
                        <span class="detail-value">${email}</span>
                    </div>
                    <div class="detail-row">
                        <span class="detail-label">Teléfono:</span>
                        <span class="detail-value">${phone}</span>
                    </div>
                    <div class="detail-row" style="border-bottom: none;">
                        <span class="detail-label">Servicio de Interés:</span>
                        <span class="detail-value">${resolvedServiceName}</span>
                    </div>
                </div>

                <div class="highlight-box">
                    <h3 style="color: ${MONDO_EMAIL.malva}; margin-top: 0;">💬 Mensaje del Cliente</h3>
                    <p style="white-space: pre-wrap; margin: 0;">${message}</p>
                </div>

                <div class="contact-box">
                    <p><strong>📱 Contacto directo</strong></p>
                    <p>Email: <a href="mailto:${email}" style="color: ${MONDO_EMAIL.malva};">${email}</a></p>
                    <p>Teléfono: <a href="tel:${phone}" style="color: ${MONDO_EMAIL.malva};">${phone}</a></p>
                </div>

                <div class="footer">
                    <p>Esta consulta fue enviada desde el formulario de contacto de la web</p>
                    <p>© ${new Date().getFullYear()} MONDO - Todos los derechos reservados</p>
                </div>
            </div>
        </body>
        </html>
    `;
};

// Función para generar HTML del email de consulta
const generateInquiryHTML = (data) => {
  const formatItems = (items) => {
    return items
      .map(
        (item) => `
            <tr>
                <td style="padding: 8px; border-bottom: 1px solid #eee;">
                    <strong>${item.name}</strong><br>
                    <small>Cantidad: ${item.quantity} x €${item.price}</small>
                </td>
                <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: right;">
                    €${(item.price * item.quantity).toFixed(2)}
                </td>
            </tr>
        `
      )
      .join("");
  };

  return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Consulta sobre Pedido #${data.orderId}</title>
            <style>
                ${getInternalEmailStyles()}
                .table { width: 100%; border-collapse: collapse; margin: 15px 0; }
                .table th, .table td { padding: 8px; text-align: left; border-bottom: 1px solid ${MONDO_EMAIL.border}; }
                .table th { background-color: ${MONDO_EMAIL.eggshell}; font-weight: bold; color: ${MONDO_EMAIL.malva}; }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <div class="logo">MONDO</div>
                    <h2>Consulta sobre pedido</h2>
                    <p>Cliente solicita información</p>
                </div>

                    <div class="info-box">
                        <h3 style="color: ${MONDO_EMAIL.malva};">Información del Cliente</h3>
                        <p><strong>Nombre:</strong> ${data.customerName}</p>
                        <p><strong>Email:</strong> ${data.customerEmail}</p>
                        <p><strong>Teléfono:</strong> ${data.customerPhone}</p>
                    </div>

                    <div class="info-box">
                        <h3>📦 Detalles del Pedido</h3>
                        <p><strong>Número de Pedido:</strong> #${
                          data.orderId
                        }</p>
                        <p><strong>Código de Seguimiento:</strong> <code>${
                          data.trackingCode
                        }</code></p>
                        <p><strong>Estado Actual:</strong> ${
                          data.orderStatus
                        }</p>
                        <p><strong>Monto Total:</strong> €${
                          data.totalAmount
                        }</p>
                    </div>

                    <div class="info-box">
                        <h3>️ Productos del Pedido</h3>
                        <table class="table">
                            <thead>
                                <tr>
                                    <th>Producto</th>
                                    <th style="text-align: right;">Precio</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${formatItems(data.orderItems)}
                            </tbody>
                        </table>
                    </div>

                    <div class="highlight-box">
                        <p><strong>💬 El cliente ha solicitado información sobre este pedido.</strong></p>
                        <p>Por favor, contacta con ${
                          data.customerName
                        } lo antes posible para resolver su consulta.</p>
                    </div>

                    <div class="contact-box">
                        <p><strong>📱 Contacto directo</strong></p>
                        <p>Email: <a href="mailto:${data.customerEmail}" style="color: ${MONDO_EMAIL.malva};">${data.customerEmail}</a></p>
                        <p>Teléfono: <a href="tel:${data.customerPhone}" style="color: ${MONDO_EMAIL.malva};">${data.customerPhone}</a></p>
                    </div>

                <div class="footer">
                    <p>Alerta automática desde la web de MONDO</p>
                    <p>© ${new Date().getFullYear()} MONDO</p>
                </div>
            </div>
        </body>
        </html>
    `;
};

// Función para enviar email de contacto
const sendContactEmail = async (req, res) => {
  const { name, email, phone, message, service, serviceName } = req.body;

  console.log("📧 Enviando email de contacto de:", name);

  try {
    const transporter = createTransporter();

    if (!transporter) {
      console.error("❌ No se pudo crear el transporter de email");
      return res.status(500).json({
        success: false,
        error: "Email no configurado",
      });
    }

    // Generar HTML del email
    const htmlContent = generateContactHTML({
      name,
      email,
      phone,
      message,
      service,
      serviceName,
    });

    // Configurar opciones del email
    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: "vpp.mondo@gmail.com", // Email de Mondo
      subject: `📧 Nueva Consulta de Contacto - ${name}`,
      html: htmlContent,
    };

    // Enviar email
    const info = await transporter.sendMail(mailOptions);
    console.log(
      "✅ Email de contacto enviado exitosamente a vpp.mondo@gmail.com"
    );

    res.json({
      success: true,
      message: "Email enviado exitosamente",
    });
  } catch (error) {
    console.error("❌ Error enviando email de contacto:", error);
    res.status(500).json({
      success: false,
      error: "Error enviando email",
    });
  }
};

// Función para enviar email de consulta sobre pedido
const sendInquiryEmail = async (req, res) => {
  const {
    customerName,
    customerEmail,
    customerPhone,
    trackingCode,
    orderId,
    orderStatus,
    orderItems,
    totalAmount,
  } = req.body;

  console.log("📧 Enviando email de consulta para pedido:", orderId);

  try {
    const transporter = createTransporter();

    if (!transporter) {
      console.error("❌ No se pudo crear el transporter de email");
      return res.status(500).json({
        success: false,
        error: "Email no configurado",
      });
    }

    // Generar HTML del email
    const htmlContent = generateInquiryHTML({
      customerName,
      customerEmail,
      customerPhone,
      trackingCode,
      orderId,
      orderStatus,
      orderItems,
      totalAmount,
    });

    // Configurar opciones del email
    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: "vpp.mondo@gmail.com", // Email de Mondo
      subject: `Consulta sobre Pedido #${orderId} - ${customerName}`,
      html: htmlContent,
    };

    // Enviar email
    const info = await transporter.sendMail(mailOptions);
    console.log(
      "✅ Email de consulta enviado exitosamente a vpp.mondo@gmail.com"
    );

    res.json({
      success: true,
      message: "Email enviado exitosamente",
    });
  } catch (error) {
    console.error("❌ Error enviando email de consulta:", error);
    res.status(500).json({
      success: false,
      error: "Error enviando email",
    });
  }
};

// Función para enviar email de confirmación de pedido de productos
const sendProductOrderConfirmation = async (orderData) => {
  try {
    console.log(
      "📧 Intentando enviar email de confirmación de producto a:",
      orderData.customerEmail
    );

    const transporter = createTransporter();

    if (!transporter) {
      console.error("❌ No se pudo crear el transporter de email");
      return { success: false, error: "Email no configurado" };
    }

    const mailOptions = {
      from: `"MONDO" <${process.env.EMAIL_USER}>`,
      to: orderData.customerEmail,
      subject: `Confirmación de pedido - MONDO`,
      html: await generateProductOrderHTML(orderData),
    };

    console.log("📧 Enviando email de producto con opciones:", {
      to: mailOptions.to,
      subject: mailOptions.subject,
      from: mailOptions.from,
    });

    const info = await transporter.sendMail(mailOptions);
    console.log(
      "✅ Email de confirmación de producto enviado exitosamente:",
      info.messageId
    );
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(
      "❌ Error enviando email de confirmación de producto:",
      error
    );
    console.error("❌ Detalles del error:", {
      message: error.message,
      code: error.code,
      command: error.command,
    });
    return { success: false, error: error.message };
  }
};

// Función para enviar email de confirmación
const sendBookingConfirmation = async (bookingData, qrCode) => {
  try {
    console.log(
      "📧 Intentando enviar email de confirmación a:",
      bookingData.customerEmail
    );

    const transporter = createTransporter();

    if (!transporter) {
      console.error("❌ No se pudo crear el transporter de email");
      return { success: false, error: "Email no configurado" };
    }

    const htmlContent = await generateEmailHTML(bookingData, qrCode);

    const mailOptions = {
      from: `"MONDO" <${process.env.EMAIL_USER}>`,
      to: bookingData.customerEmail,
      subject: `✅ Confirmación de Reserva - ${bookingData.serviceName}`,
      html: htmlContent,
    };
    const mailAlert = {
      from: `"MONDO" <${process.env.EMAIL_USER}>`,
      to: "vpp.mondo@gmail.com",
      subject: `✅ Nueva cita pagada - ${bookingData.serviceName}`,
      html: generateBookingAlertHTML(bookingData),
    };
    console.log("📧 Enviando email con opciones:", {
      to: mailOptions.to,
      subject: mailOptions.subject,
      from: mailOptions.from,
    });

    const info = await transporter.sendMail(mailOptions);
    const infoAlert = await transporter.sendMail(mailAlert);

    console.log(
      "✅ Email de confirmación enviado exitosamente:",
      info.messageId
    );
    console.log(
      "✅ Email de alerta enviado exitosamente:",
      infoAlert.messageId
    );
    return {
      success: true,
      messageId: info.messageId,
      infoAlert: infoAlert.messageId,
    };
  } catch (error) {
    console.error("❌ Error enviando email de confirmación:", error);
    console.error("❌ Detalles del error:", {
      message: error.message,
      code: error.code,
      command: error.command,
    });
    return { success: false, error: error.message };
  }
};

// Función para enviar email de recordatorio (opcional)
const sendBookingReminder = async (bookingData) => {
  try {
    const transporter = createTransporter();

    if (!transporter) {
      console.error("❌ No se pudo crear el transporter de email");
      return { success: false, error: "Email no configurado" };
    }

    const reminderHTML = `
            <!DOCTYPE html>
            <html lang="es">
            <head>
                <meta charset="UTF-8">
                <title>Recordatorio de Cita - MONDO</title>
            </head>
            <body>
                <h2>Hola ${bookingData.customerName},</h2>
                <p>Te recordamos que tienes una cita mañana:</p>
                <p><strong>Servicio:</strong> ${bookingData.serviceName}</p>
                <p><strong>Fecha:</strong> ${formatAppointmentDateOnly(
                  bookingData.appointmentDate
                )}</p>
                <p><strong>Hora:</strong> ${formatAppointmentTimeOnly(
                  bookingData.appointmentDate
                )}</p>
                <p>¡Te esperamos!</p>
            </body>
            </html>
        `;

    const mailOptions = {
      from: `"MONDO" <${process.env.EMAIL_USER}>`,
      to: bookingData.customerEmail,
      subject: `📅 Recordatorio de Cita - ${bookingData.serviceName}`,
      html: reminderHTML,
    };

    const info = await transporter.sendMail(mailOptions);
    console.log("✅ Email de recordatorio enviado:", info.messageId);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error("❌ Error enviando recordatorio:", error);
    return { success: false, error: error.message };
  }
};

module.exports = {
  sendBookingConfirmation,
  sendBookingReminder,
  sendProductOrderConfirmation,
  sendProductOrderAlert,
  sendInquiryEmail,
  sendContactEmail,
  generateInquiryHTML,
  generateContactHTML,
};
