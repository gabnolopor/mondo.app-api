const { pool } = require("../database");

const facialesController = {
    //funcion para obtener los rituales faciales (TODOS, sin filtro de activos)
    getFaciales(req, res) {
        // Mostrar TODOS los faciales, sin filtro de activos
        let comandoFaciales = "SELECT * FROM ritual_facial ORDER BY id_ritualFacial DESC";
        pool.query(comandoFaciales, (err, resultados, campos) => {
            if (err) {
                console.error('Error fetching faciales:', err);
                return res.status(500).json({ error: err.message });
            }
            res.json(resultados);
        });
    },

    //funcion para obtener los ultimos rituales faciales (SOLO activos)
    getLatestFaciales(req, res) {
        // Solo faciales activos para la vista pública
        let comandoFaciales = "SELECT * FROM ritual_facial WHERE active = true ORDER BY id_ritualFacial DESC";
        pool.query(comandoFaciales, (err, resultados, campos) => {
            if (err) {
                console.error('Error fetching latest faciales:', err);
                return res.status(500).json({ error: err.message });
            }
            res.json(resultados);
        });
    },

    // Function to submit a facial form
    facialFormSubmit(req, res) {
        let { nombre, descripcion, precio, precioPareja, duracion, image_url } = req.body;
        
        // active se establece automáticamente como true
        let comandoForm = "INSERT INTO ritual_facial (nombre_ritualFacial, descripcion_ritualFacial, precio_ritualFacial, precio_ritualFacialPareja, duracion_ritualFacial, active, image_url) VALUES (?, ?, ?, ?, ?, true, ?)";
        pool.query(comandoForm, [nombre, descripcion, precio, precioPareja, duracion, image_url || null], (err, resultados) => {
            if (err) {
                console.error('Error creating facial:', err);
                return res.status(500).json({ error: err.message });
            }
            res.json({ 
                success: true, 
                message: 'Facial creado exitosamente',
                id: resultados.insertId 
            });
        });
    },

    //funcion para actualizar un facial
    updateFacial(req, res) {
        let { id } = req.params;
        let { nombre, descripcion, precio, precioPareja, duracion, image_url } = req.body;
        
        let comandoUpdate = image_url
            ? "UPDATE ritual_facial SET nombre_ritualFacial = ?, descripcion_ritualFacial = ?, precio_ritualFacial = ?, precio_ritualFacialPareja = ?, duracion_ritualFacial = ?, active = true, image_url = ? WHERE id_ritualFacial = ?"
            : "UPDATE ritual_facial SET nombre_ritualFacial = ?, descripcion_ritualFacial = ?, precio_ritualFacial = ?, precio_ritualFacialPareja = ?, duracion_ritualFacial = ?, active = true WHERE id_ritualFacial = ?";
        const params = [nombre, descripcion, precio, precioPareja, duracion];
        if (image_url) params.push(image_url);
        params.push(id);
        pool.query(comandoUpdate, params, (err, resultados) => {
            if (err) {
                console.error('Error updating facial:', err);
                return res.status(500).json({ error: err.message });
            }
            
            if (resultados.affectedRows === 0) {
                return res.status(404).json({ error: 'Facial no encontrado' });
            }
            
            res.json({ 
                success: true, 
                message: 'Facial actualizado exitosamente' 
            });
        });
    },

    // Function to delete a facial
    deleteFacial(req, res) {
        let { id } = req.params;
        let comandoDelete = "DELETE FROM ritual_facial WHERE id_ritualFacial = ?";
        pool.query(comandoDelete, [id], (err, resultados) => {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            res.sendStatus(200);
        });
    },
    toggleActive(req, res) {
        const { id } = req.params;
        
        const query = 'UPDATE ritual_facial SET active = NOT active WHERE id_ritualFacial = ?';
        
        pool.query(query, [id], (err, result) => {
            if (err) {
                console.error('Error toggling service status:', err);
                return res.status(500).json({ error: 'Error toggling service status' });
            }
            
            if (result.affectedRows === 0) {
                return res.status(404).json({ error: 'Service not found' });
            }
            
            console.log('✅ Estado del servicio cambiado exitosamente:', id);
            res.json({ message: 'Estado del servicio cambiado exitosamente' });
        });
    }
};

module.exports = facialesController; 