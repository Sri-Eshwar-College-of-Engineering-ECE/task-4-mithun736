const express = require('express');
const bcrypt = require('bcrypt');
const { Pool } = require('pg');

const app = express();
app.use(express.json());

const pool = new Pool({
    user: "postgres",
    host: "localhost",
    database: "fintech",
    password: "password",
    port: 5432
});

app.post('/register', async (req, res) => {
    const { name, email, password } = req.body;
    const hash = await bcrypt.hash(password, 10);
    await pool.query(
        "INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3)",
        [name, email, hash]
    );
    res.send("User Registered");
});

app.post('/login', async (req, res) => {
    const { email, password } = req.body;
    const result = await pool.query(
        "SELECT * FROM users WHERE email=$1",
        [email]
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
        return res.status(401).send("Invalid credentials");
    }
    res.send("Login successful");
});

app.post('/pay', async (req, res) => {
    const { user_id, merchant_id, amount } = req.body;
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const user = await client.query(
            "SELECT balance FROM users WHERE user_id=$1 FOR UPDATE",
            [user_id]
        );

        if (user.rows[0].balance < amount) {
            throw new Error("Insufficient Balance");
        }

        if (amount > 100000) {
            throw new Error("Fraud Suspicion");
        }

        await client.query(
            "UPDATE users SET balance = balance - $1 WHERE user_id=$2",
            [amount, user_id]
        );

        const txn = await client.query(
            `INSERT INTO transactions(user_id, merchant_id, amount, status)
             VALUES($1,$2,$3,'SUCCESS') RETURNING txn_id`,
            [user_id, merchant_id, amount]
        );

        await client.query(
            "INSERT INTO audit_logs(txn_id, action) VALUES($1,$2)",
            [txn.rows[0].txn_id, "Payment Success"]
        );

        await client.query("COMMIT");
        res.send("Payment Successful");

    } catch (err) {
        await client.query("ROLLBACK");

        await client.query(
            `INSERT INTO transactions(user_id, merchant_id, amount, status)
             VALUES($1,$2,$3,'FAILED')`,
            [user_id, merchant_id, amount]
        );

        res.status(400).send(err.message);
    } finally {
        client.release();
    }
});

app.get('/transactions/:user_id', async (req, res) => {
    const result = await pool.query(
        "SELECT * FROM transactions WHERE user_id=$1",
        [req.params.user_id]
    );
    res.json(result.rows);
});

app.listen(3000, () => {
    console.log("Payment Gateway Running on port 3000");
});
