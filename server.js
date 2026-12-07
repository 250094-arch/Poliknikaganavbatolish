const express = require("express");
const mysql = require("mysql2/promise");
const cors = require("cors");
require("dotenv").config();

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

// MySQL bazasiga ulanish
const db = mysql.createPool({
    host: process.env.DB_HOST || "localhost",
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "smart_med",
    waitForConnections: true,
    connectionLimit: 10
});
// Server ishlayotganini tekshirish
app.get("/api", (req, res) => {
    res.json({
        success: true,
        message: "SMART MED server ishlayapti!"
    });
});

// 1. Shifokorlar ro'yxati
app.get("/api/doctors", async (req, res) => ){
    try {
        const [doctors] = await db.query(
            "SELECT id, name, specialty FROM doctors ORDER BY name"
        );

        res.json({
            success: true,
            doctors
        }); 
    }
     catch (error) {
        console.error(error);
        res.status(500).json({
            success: false,
            message: "Shifokorlarni olishda xatolik"
        });
    }
};
// 2. Qabulga yozilish
app.post("/api/appointments", async (req, res) => {
    const {
        name,
        phone,
        doctor_id,
        date,
        time
    } = req.body;

    if (!name || !phone || !doctor_id || !date || !time) {
        return res.status(400).json({
            success: false,
            message: "Barcha maydonlarni to'ldiring"
        });
    }

    if (!/^\+?[0-9\s()-]{7,20}$/.test(phone)) {
        return res.status(400).json({
            success: false,
            message: "Telefon raqami noto'g'ri"
        });
    }

    if (!Number.isInteger(Number(doctor_id))) {
        return res.status(400).json({
            success: false,
            message: "Shifokor ID noto'g'ri"
        });
    }

    const dateObj = new Date(date + "T00:00:00");
    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.test(time);

    if (
        isNaN(dateObj.getTime()) ||
        dateObj.toISOString().slice(0, 10) !== date ||
        date < new Date().toISOString().slice(0, 10) ||
        !timeMatch ||
        time < "09:00" ||
        time > "15:00"
    ) {
        return res.status(400).json({
            success: false,
            message: "Sana yoki vaqt noto'g'ri"
        });
    }
    let connection;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        // Shifokor mavjudligini tekshirish
        const [doctors] = await connection.execute(
            "SELECT id FROM doctors WHERE id = ?",
            [doctor_id]
        );

        if (doctors.length === 0) {
            await connection.rollback();
            return res.status(404).json({
                success: false,
                message: "Shifokor topilmadi"
            });
        }

        // Bemorni saqlash
        await connection.execute(
            `INSERT INTO patients (full_name, phone)
             VALUES (?, ?)
             ON DUPLICATE KEY UPDATE full_name = VALUES(full_name)`,
            [name.trim(), phone.trim()]
        );

        const [patients] = await connection.execute(
            "SELECT id FROM patients WHERE phone = ?",
            [phone.trim()]
        );

        const patientId = patients[0].id;

        // Qabulni saqlash
        await connection.execute(
            `INSERT INTO appointments
             (patient_id, doctor_id, appointment_date, appointment_time)
             VALUES (?, ?, ?, ?)`,
            [patientId, doctor_id, date, time + ":00"]
        );
      await connection.commit();

        res.status(201).json({
            success: true,
            message: "Qabulga muvaffaqiyatli yozildingiz!"
        });

    } catch (error) {
        if (connection) {
            await connection.rollback();
        }

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Bu vaqt band. Boshqa vaqtni tanlang."
            });
        }

        console.error(error);

        res.status(500).json({
            success: false,
            message: "Qabulni saqlashda xatolik"
        });

    } finally {
        if (connection) connection.release();
    }
});
 // 3. Qabullar ro'yxati
app.get("/api/appointments", async (req, res) => {
    try {
        const [appointments] = await db.query(`
            SELECT
                a.id,
                p.full_name,
                p.phone,
                d.name AS doctor_name,
                d.specialty,
                a.appointment_date,
                a.appointment_time
            FROM appointments a
            JOIN patients p ON a.patient_id = p.id
            JOIN doctors d ON a.doctor_id = d.id
            WHERE a.status = 'active'
            ORDER BY a.appointment_date, a.appointment_time
        `);

        res.json({
            success: true,
            appointments
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            success: false,
            message: "Qabullarni olishda xatolik"
        });
    }
});

// 4. Qabulni bekor qilish
app.post("/api/cancel", async (req, res) => {
    const { id, phone } = req.body;

    if (!id || !phone) {
        return res.status(400).json({
            success: false,
            message: "Qabul ID va telefon raqami kerak"
        });
    }

    try {
        const [result] = await db.execute(
            `DELETE a FROM appointments a
             JOIN patients p ON a.patient_id = p.id
             WHERE a.id = ?
             AND p.phone = ?
             AND a.status = 'active'`,
            [id, phone]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                success: false,
                message: "Qabul topilmadi"
            });
        }

        res.json({
            success: true,
            message: "Qabul bekor qilindi"
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            success: false,
            message: "Qabulni bekor qilishda xatolik"
        });
    }
});

// Serverni ishga tushirish
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`SMART MED server: http://localhost:${PORT}`);
});
