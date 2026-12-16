const express = require('express');
const { getFacultades } = require('../controllers/facultadController.js');
const router = express.Router();

// Público: se usa también en el registro de estudiantes.
router.get('/', getFacultades);

module.exports = router;