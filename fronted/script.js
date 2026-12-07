const express = require("express");
const mysql = require("mysql2/promise");
const cors = require("cors");
require("dotenv").config();

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static("public"));

const db = mysql.createPool({
    host: process.env.DB_HOST || "localhost",
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "smart_med",
    waitForConnections: true,
    connectionLimit: 10
});

// Server tekshirish
app.get("/api", (req, res) => {
    res.json({
        success: true,
        message: "SMART MED server ishlayapti!"
    });
});

// 1. Shifokorlar
app.get("/api/doctors", async (req, res) => {
    try {
        const [doctors] = await db.query(
            "SELECT id, name, specialty FROM doctors ORDER BY name"
        );

        res.json({ success: true, doctors });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            success: false,
            message: "Shifokorlarni olishda xatolik"
        });
    }
});

// 2. Qabulga yozilish
app.post("/api/appointments", async (req, res) => {
    const { name, phone, doctor_id, date, time } = req.body;

    if (!name || !phone || !doctor_id || !date || !time) {
        return res.status(400).json({
            success: false,
            message: "Barcha maydonlarni to'ldiring"
        });
    }
    const cleanName = String(name).trim();
    const cleanPhone = String(phone).trim();
    const cleanDate = String(date);
    const cleanTime = String(time);

    if (cleanName.length < 3 || cleanName.length > 150) {
        return res.status(400).json({
            success: false,
            message: "Ism noto'g'ri kiritilgan"
        });
    }

    if (!/^\+?[0-9\s()-]{7,20}$/.test(cleanPhone)) {
        return res.status(400).json({
            success: false,
            message: "Telefon raqami noto'g'ri"
        });
    }

    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanDate);
    const timeMatch = /^(\d{2}):(\d{2})$/.exec(cleanTime);

    if (!dateMatch || !timeMatch) {
        return res.status(400).json({
            success: false,
            message: "Sana yoki vaqt formati noto'g'ri"
        });
    }

    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);

    const checkDate = new Date(Date.UTC(year, month - 1, day));

    if (
        checkDate.getUTCFullYear() !== year ||
        checkDate.getUTCMonth() !== month - 1 ||
        checkDate.getUTCDate() !== day
    ) {
        return res.status(400).json({
            success: false,
            message: "Mavjud bo'lmagan sana"
        });
    }

    const today = new Date();
    const todayString =
        today.getFullYear() + "-" +
        String(today.getMonth() + 1).padStart(2, "0") + "-" +
        String(today.getDate()).padStart(2, "0");
         const allowedTimes = [
        "09:00", "10:00", "11:00",
        "12:00", "14:00", "15:00"
    ];

    if (
        cleanDate < todayString ||
        !allowedTimes.includes(cleanTime)
    ) {
        return res.status(400).json({
            success: false,
            message: "Sana yoki qabul vaqti noto'g'ri"
        });
    }

    let connection;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        const [doctors] = await connection.execute(
            "SELECT id FROM doctors WHERE id = ?",
            [Number(doctor_id)]
        );

        if (doctors.length === 0) {
            await connection.rollback();
            return res.status(404).json({
                success: false,
                message: "Shifokor topilmadi"
            });
        }

        await connection.execute(
            `INSERT INTO patients (full_name, phone)
             VALUES (?, ?)
             ON DUPLICATE KEY UPDATE full_name = ?`,
            [cleanName, cleanPhone, cleanName]
        );

        const [patients] = await connection.execute(
            "SELECT id FROM patients WHERE phone = ?",
            [cleanPhone]
        );

        await connection.execute(
            `INSERT INTO appointments
            (patient_id, doctor_id, appointment_date, appointment_time)
            VALUES (?, ?, ?, ?)`,
            [
                patients[0].id,
                Number(doctor_id),
                cleanDate,
                cleanTime + ":00"
            ]
        );

        await connection.commit();

        res.status(201).json({
            success: true,
            message: "Qabulga muvaffaqiyatli yozildingiz!"
        });

    } catch (error) {
        if (connection) await connection.rollback();

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Bu shifokor tanlangan vaqtda band!"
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
// 3. Bemor qabullarini telefon orqali ko'rish
app.get("/api/appointments", async (req, res) => {
    const phone = String(req.query.phone || "").trim();

    if (!phone) {
        return res.status(400).json({
            success: false,
            message: "Telefon raqamini kiriting"
        });
    }

    try {
        const [appointments] = await db.execute(
            `SELECT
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
             WHERE p.phone = ?
             AND a.status = 'active'
             ORDER BY a.appointment_date, a.appointment_time`,
            [phone]
        );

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
            message: "Qabul ID va telefon kerak"
        });
    }

    try {
        const [result] = await db.execute(
            `DELETE a FROM appointments a
             JOIN patients p ON a.patient_id = p.id
             WHERE a.id = ? AND p.phone = ?
             AND a.status = 'active'`,
            [Number(id), String(phone).trim()]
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
            message: "Bekor qilishda xatolik"
        });
    }
});

// Serverni ishga tushirish
const PORT = process.env.PORT || 3000;

async function startServer() {
    try {
        await db.query("SELECT 1");

        app.listen(PORT, () => {
            console.log("SMART MED server ishga tushdi!");
            console.log(`http://localhost:${PORT}`);
        });
    } catch (error) {
        console.error("Database ulanishida xatolik:", error.message);
        process.exit(1);
    }
}

startServer();
const doctorSelect = document.getElementById("doctor");
const doctorCards = document.getElementById("doctorCards");
const bookingForm = document.getElementById("appointmentForm");
const bookingMessage = document.getElementById("bookingMessage");

const searchForm = document.getElementById("searchForm");
const searchMessage = document.getElementById("searchMessage");
const appointmentsList = document.getElementById("appointmentsList");

// Xabar chiqarish
function showMessage(element, message, success = false) {
    element.textContent = message;
    element.style.color = success ? "#16834b" : "#d04444";
}

// Shifokorlarni yuklash
async function loadDoctors() {
    try {
        const response = await fetch("/api/doctors");
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message);
        }

        doctorSelect.innerHTML =
            '<option value="">Shifokorni tanlang</option>';

        doctorCards.innerHTML = "";

        data.doctors.forEach(doctor => {
            const option = document.createElement("option");
            option.value = doctor.id;
            option.textContent =
                doctor.name + " — " + doctor.specialty;

            doctorSelect.appendChild(option);

            const card = document.createElement("article");
            card.className = "card doctor-card";

            const heading = document.createElement("h3");
            heading.textContent = doctor.name;

            const specialty = document.createElement("p");
            specialty.textContent = doctor.specialty;

            card.append(heading, specialty);
            doctorCards.appendChild(card);
        });
         } catch (error) {
        doctorCards.textContent =
            "Shifokorlarni yuklashda xatolik yuz berdi.";
    }
}

// Qabulga yozilish
bookingForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const appointment = {
        name: document.getElementById("name").value.trim(),
        phone: document.getElementById("phone").value.trim(),
        doctor_id: Number(doctorSelect.value),
        date: document.getElementById("date").value,
        time: document.getElementById("time").value
    };

    try {
        showMessage(bookingMessage, "Ma'lumot yuborilmoqda...");

        const response = await fetch("/api/appointments", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(appointment)
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message);
        }

        showMessage(bookingMessage, data.message, true);

        bookingForm.reset();

    } catch (error) {
        showMessage(
            bookingMessage,
            error.message || "Server bilan aloqa yo'q"
        );
    }
});

// Bemor qabullarini qidirish
searchForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const phone = document.getElementById("searchPhone").value.trim();

    try {
        showMessage(searchMessage, "Qidirilmoqda...");
        appointmentsList.innerHTML = "";

        const response = await fetch(
            "/api/appointments?phone=" + encodeURIComponent(phone)
        );

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message);
        }

        if (data.appointments.length === 0) {
            showMessage(searchMessage, "Sizda faol qabullar topilmadi.");
            return;
        }

        showMessage(searchMessage, "Qabullar topildi.", true);

        data.appointments.forEach(appointment => {
            const card = document.createElement("div");
            card.className = "appointment-item";
             const title = document.createElement("h3");
            title.textContent = appointment.doctor_name;

            const patient = document.createElement("p");
            patient.textContent = "Bemor: " + appointment.full_name;

            const specialty = document.createElement("p");
            specialty.textContent =
                "Mutaxassislik: " + appointment.specialty;

            const date = document.createElement("p");
            date.textContent =
                "Sana: " + appointment.appointment_date;

            const time = document.createElement("p");
            time.textContent =
                "Vaqt: " + appointment.appointment_time;

            const cancelButton = document.createElement("button");
            cancelButton.className = "cancel-btn";
            cancelButton.textContent = "Qabulni bekor qilish";

            cancelButton.addEventListener("click", async () => {
                await cancelAppointment(
                    appointment.id,
                    phone
                );
            });

            card.append(
                title,
                patient,
                specialty,
                date,
                time,
                cancelButton
            );

            appointmentsList.appendChild(card);
        });

    } catch (error) {
        showMessage(
            searchMessage,
            error.message || "Qidirishda xatolik"
        );
    }
});

// Qabulni bekor qilish
async function cancelAppointment(id, phone) {
    const confirmed = confirm(
        "Haqiqatan ham qabulni bekor qilmoqchimisiz?"
    );

    if (!confirmed) return;

    try {
        const response = await fetch("/api/cancel", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ id, phone })
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message);
        }

        showMessage(searchMessage, data.message, true);

        searchForm.requestSubmit();

    } catch (error) {
        showMessage(
            searchMessage,
            error.message || "Bekor qilishda xatolik"
        );
    }
}

// Sahifa ochilganda shifokorlarni yuklash
loadDoctors();