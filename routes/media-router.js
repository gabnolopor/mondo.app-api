const express = require('express');
const multer = require('multer');
const mediaController = require('../controller/media-controller');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter(req, file, callback) {
        if (!file.mimetype || !file.mimetype.startsWith('image/')) {
            return callback(new Error('El archivo tiene que ser una imagen'));
        }
        callback(null, true);
    },
});

const router = express.Router();

router.post('/upload', (req, res) => {
    upload.single('image')(req, res, (err) => {
        if (err) {
            return res.status(400).json({ error: err.message });
        }
        mediaController.upload(req, res);
    });
});

module.exports = router;
