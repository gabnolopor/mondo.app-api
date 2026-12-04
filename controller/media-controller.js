const cloudinary = require('cloudinary').v2;

const FOLDERS = {
    masajes: 'mondo/masajes',
    rituales: 'mondo/rituales',
    faciales: 'mondo/faciales',
    paquetes: 'mondo/paquetes',
};

function isConfigured() {
    return Boolean(
        process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET
    );
}

function configure() {
    cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
    });
}

const mediaController = {
    upload(req, res) {
        if (!isConfigured()) {
            return res.status(503).json({
                error: 'Cloudinary no está configurado. Añade CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY y CLOUDINARY_API_SECRET en el servidor.',
            });
        }
        if (!req.file) {
            return res.status(400).json({ error: 'Falta la imagen' });
        }

        const folder = FOLDERS[req.body.folder];
        if (!folder) {
            return res.status(400).json({ error: 'Carpeta de imagen no válida' });
        }

        configure();
        const uploadStream = cloudinary.uploader.upload_stream(
            { folder, resource_type: 'image' },
            (err, result) => {
                if (err) {
                    console.error('Error subiendo a Cloudinary:', err);
                    return res.status(500).json({ error: 'No se pudo subir la imagen' });
                }
                res.json({
                    url: result.secure_url,
                    publicId: result.public_id,
                });
            }
        );
        uploadStream.end(req.file.buffer);
    },
};

module.exports = mediaController;
