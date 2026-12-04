const { pool } = require('../database');

const TABLES = ['masajes', 'rituales', 'ritual_facial', 'products'];

function ensureColumn(table, done) {
    pool.query(`SHOW COLUMNS FROM \`${table}\` LIKE 'image_url'`, (err, results) => {
        if (err) {
            console.error(`Error comprobando ${table}.image_url:`, err.message);
            return done();
        }
        if (results.length > 0) {
            return done();
        }
        pool.query(
            `ALTER TABLE \`${table}\` ADD COLUMN image_url VARCHAR(512) NULL`,
            (alterErr) => {
                if (alterErr) {
                    console.error(`Error creando ${table}.image_url:`, alterErr.message);
                } else {
                    console.log(`✅ Columna ${table}.image_url creada`);
                }
                done();
            }
        );
    });
}

function ensureProductOrderStatus(done) {
    pool.query("SHOW COLUMNS FROM product_orders LIKE 'status'", (err, results) => {
        if (err) {
            console.error('Error comprobando product_orders.status:', err.message);
            return done();
        }
        const columnType = results[0] && results[0].Type ? results[0].Type : '';
        if (columnType.includes("'collected'")) {
            return done();
        }
        pool.query(
            "ALTER TABLE product_orders MODIFY status ENUM('pending','paid','collected','shipped','delivered','cancelled') NULL DEFAULT 'pending'",
            (alterErr) => {
                if (alterErr) {
                    console.error('Error actualizando product_orders.status:', alterErr.message);
                } else {
                    console.log('✅ Estado collected añadido a product_orders');
                }
                done();
            }
        );
    });
}

function ensureImageUrlColumns(callback) {
    const done = typeof callback === 'function' ? callback : () => {};
    let index = 0;
    const next = () => {
        if (index >= TABLES.length) {
            return ensureProductOrderStatus(done);
        }
        const table = TABLES[index];
        index += 1;
        ensureColumn(table, next);
    };
    next();
}

module.exports = { ensureImageUrlColumns };
