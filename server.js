const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json()); // Để backend đọc được dữ liệu JSON từ Host gửi lên

const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*", // Cho phép mọi Frontend kết nối trong giai đoạn dev
        methods: ["GET", "POST"]
    }
});

// Biến lưu trữ trạng thái trận đấu hiện tại ngay trên RAM (In-memory State)
let gameState = {
    teamA: { name: "Team A", score: 0, members: [] },
    teamB: { name: "Team B", score: 0, members: [] },
    currentQuestion: null,
    activeBuzzer: null, // Thí sinh nào đang giành quyền bấm chuông
    status: "waiting"   // waiting, ready, playing
};

// 1. API HTTP: Nơi Host gửi thông tin thiết lập trận đấu lên (Tên đội tùy biến)
app.post('/api/setup-match', (req, res) => {
    const { teamAName, teamBName } = req.body;

    // Kiểm tra nếu Host quên nhập tên đội
    if (!teamAName || !teamBName) {
        return res.status(400).json({ message: "Vui lòng nhập đầy đủ tên 2 đội." });
    }

    // Cập nhật tên đội tùy biến vào trạng thái tổng của trận đấu
    gameState.teamA.name = teamAName;
    gameState.teamB.name = teamBName;
    gameState.teamA.score = 0;
    gameState.teamB.score = 0;
    gameState.status = "ready";

    // HÀNH ĐỘNG CỐT LÕI: Phát tín hiệu Real-time báo cho TẤT CẢ các màn hình (Thí sinh, Khán giả) cập nhật tên mới
    io.emit('gameStateUpdated', gameState);

    console.log(`\n[Hệ thống] Trận đấu mới đã thiết lập thành công:`);
    console.log(`Đội Xanh (A): ${teamAName} v Đội Đỏ (B): ${teamBName}\n`);

    res.status(200).json({ message: "Thiết lập trận đấu thành công!", gameState });
});

// 2. Kết nối Socket.io xử lý các tương tác thời gian thực
io.on('connection', (socket) => {
    console.log(`[Socket] Có thiết bị vừa kết nối. ID: ${socket.id}`);

    // Ngay khi một màn hình (ví dụ Màn hình chiếu) vừa mở lên, gửi ngay trạng thái game hiện tại cho họ
    socket.emit('gameStateUpdated', gameState);

    // Lắng nghe lệnh Reset trận đấu hoặc Reset chuông từ màn hình điều khiển
    socket.on('resetBuzzer', () => {
        gameState.activeBuzzer = null;
        io.emit('buzzerReset');
    });

    socket.on('disconnect', () => {
        console.log(`[Socket] Thiết bị ngắt kết nối. ID: ${socket.id}`);
    });
});

// Lấy cổng từ file .env, nếu không có thì mặc định dùng cổng 5000
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
    console.log(`============ UNIVERSITY CHALLENGE BACKEND ============`);
    console.log(`Server đang chạy ổn định tại cổng: ${PORT}`);
    console.log(`Sẵn sàng nhận lệnh setup trận đấu từ Host!`);
    console.log(`======================================================`);
});