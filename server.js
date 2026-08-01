const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*" }
});

app.use(express.json());
// Phục vụ tệp phương tiện tĩnh (images/audio)
app.use('/assets', express.static(path.join(__dirname, 'assets')));

// Trạng thái trận đấu (Game State) lưu trên bộ nhớ RAM của Server
let gameState = {
    status: "ready", // "ready" | "starter_active" | "starter_locked" | "bonus_phase"
    teamA: { id: "teamA", name: "Team A", score: 0, members: [] },
    teamB: { id: "teamB", name: "Team B", score: 0, members: [] },
    activeBuzzer: null,      // Thông tin người cướp chuông thành công
    attemptedTeams: [],      // Danh sách các đội đã bấm/trả lời câu Starter hiện tại
    starterCounter: 1,       // Đếm số thứ tự câu Starter
    bonusCounter: 0,         // Đếm số thứ tự bộ Bonus
    currentBonus: {
        awardedTeam: null,   // Đội được quyền trả lời Bonus ("teamA" hoặc "teamB")
        subIndex: 0,         // Câu phụ số 1, 2, hoặc 3
        showAnswer: false,   // Bật/tắt hiển thị đáp án
        showMedia: false     // Bật/tắt file phương tiện
    }
};

// API tùy biến (customise) thông tin hai đội bóng
app.post('/api/setup-match', (req, res) => {
    const { teamAName, teamBName } = req.body;
    if (teamAName) gameState.teamA.name = teamAName;
    if (teamBName) gameState.teamB.name = teamBName;
    
    // Reset điểm số và bộ đếm trận đấu
    gameState.teamA.score = 0;
    gameState.teamB.score = 0;
    gameState.starterCounter = 1;
    gameState.bonusCounter = 0;
    gameState.status = "ready";

    io.emit('gameStateUpdated', gameState);
    
    console.log(`[Setup] Trận đấu đã khởi tạo: ${gameState.teamA.name} VS ${gameState.teamB.name}`);
    res.json({ message: "Thiết lập trận đấu thành công!", gameState });
});

// Xử lý giao tiếp thời gian thực qua Socket.io
io.on('connection', (socket) => {
    console.log(`[Socket] Thiết bị kết nối mới: ${socket.id}`);

    // Gửi trạng thái hiện tại để đồng bộ hóa (synchronise) ngay lập tức
    socket.emit('gameStateUpdated', gameState);

    // 1. Host mở chuông cho câu Starter mới
    socket.on('startStarterQuestion', () => {
        gameState.status = "starter_active";
        gameState.activeBuzzer = null;
        gameState.attemptedTeams = []; // Reset danh sách đội đã thử bấm
        io.emit('gameStateUpdated', gameState);
        io.emit('buzzerOpened');
        console.log(`[Starter #${gameState.starterCounter}] Mở chuông.`);
    });

    // 2. Logic cướp chuông (Buzzer Lockout Logic)
    socket.on('pressBuzzer', (data) => {
        // Chỉ xử lý nếu chuông đang mở VÀ đội này chưa từng bấm sai câu này
        if (gameState.status === "starter_active" && 
            gameState.activeBuzzer === null && 
            !gameState.attemptedTeams.includes(data.team)) {
            
            gameState.status = "starter_locked";
            gameState.activeBuzzer = {
                team: data.team,
                player: data.player,
                teamName: gameState[data.team].name,
                timestamp: Date.now()
            };

            io.emit('gameStateUpdated', gameState);
            io.emit('buzzerLocked', gameState.activeBuzzer);
            console.log(`[Chuông] ${data.player} (${gameState[data.team].name}) cướp chuông.`);
        }
    });

    // 3. Host giải quyết kết quả câu Starter
    socket.on('resolveStarter', (data) => {
        // data: { isCorrect: boolean, penalty: boolean }
        if (!gameState.activeBuzzer) return;

        const actingTeam = gameState.activeBuzzer.team;

        if (data.isCorrect) {
            // Trả lời ĐÚNG: +10 điểm và trao quyền trả lời lượt Bonus
            gameState[actingTeam].score += 10;
            console.log(`[Starter] ${gameState[actingTeam].name} ĐÚNG! +10 điểm.`);
            
            gameState.status = "bonus_phase";
            gameState.currentBonus = {
                awardedTeam: actingTeam,
                subIndex: 1,
                showAnswer: false,
                showMedia: false
            };
            gameState.bonusCounter += 1;
            gameState.activeBuzzer = null;
        } else {
            // Trả lời SAI
            if (data.penalty) {
                gameState[actingTeam].score -= 5; // Trừ 5 điểm nếu ngắt lời MC
                console.log(`[Starter] ${gameState[actingTeam].name} bị PHẠT! -5 điểm.`);
            }

            // Ghi nhận đội này đã bấm câu này
            gameState.attemptedTeams.push(actingTeam);
            gameState.activeBuzzer = null;

            // Kiểm tra nếu đội còn lại vẫn còn lượt bấm
            if (gameState.attemptedTeams.length < 2) {
                gameState.status = "starter_active";
                console.log(`[Starter] Mở lại chuông cho đội còn lại.`);
            } else {
                // Cả 2 đội đều đã thử và sai
                gameState.status = "ready";
                console.log(`[Starter] Kết thúc câu #${gameState.starterCounter} (Cả hai đội đều sai).`);
            }
        }

        io.emit('gameStateUpdated', gameState);
    });

    // 4. Host điều khiển từng câu hỏi phụ trong lượt Bonus (Incremental Progression)
    socket.on('triggerBonusSubQuestion', (data) => {
        // data: { subIndex: 1 | 2 | 3 }
        if (gameState.status !== "bonus_phase") return;

        gameState.currentBonus.subIndex = data.subIndex;
        gameState.currentBonus.showAnswer = false;
        gameState.currentBonus.showMedia = true;

        io.emit('gameStateUpdated', gameState);
        console.log(`[Bonus #${gameState.bonusCounter}] Chuyển sang câu phụ ${data.subIndex}.`);
    });

    // 5. Host bật/tắt đáp án câu hỏi Bonus
    socket.on('toggleBonusAnswer', (data) => {
        // data: { showAnswer: boolean }
        if (gameState.status !== "bonus_phase") return;

        gameState.currentBonus.showAnswer = data.showAnswer;
        io.emit('gameStateUpdated', gameState);
    });

    // 6. Host chốt điểm câu phụ Bonus (+5 điểm cho mỗi câu đúng)
    socket.on('resolveBonusSubQuestion', (data) => {
        // data: { isCorrect: boolean }
        if (gameState.status !== "bonus_phase" || !gameState.currentBonus.awardedTeam) return;

        const targetTeam = gameState.currentBonus.awardedTeam;
        if (data.isCorrect) {
            gameState[targetTeam].score += 5;
            console.log(`[Bonus] ${gameState[targetTeam].name} ĐÚNG câu phụ ${gameState.currentBonus.subIndex}! +5 điểm.`);
        }

        io.emit('gameStateUpdated', gameState);
    });

    // 7. Hoàn thành lượt Bonus, chuẩn bị cho câu Starter tiếp theo
    socket.on('finishBonusAndNextStarter', () => {
        gameState.status = "ready";
        gameState.starterCounter += 1;
        gameState.activeBuzzer = null;
        gameState.currentBonus = { awardedTeam: null, subIndex: 0, showAnswer: false, showMedia: false };

        io.emit('gameStateUpdated', gameState);
        console.log(`[Trận đấu] Sẵn sàng cho câu Starter #${gameState.starterCounter}.`);
    });

    socket.on('disconnect', () => {
        console.log(`[Socket] Ngắt kết nối: ${socket.id}`);
    });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
    console.log(`======================================================`);
    console.log(` UNIVERSITY CHALLENGE BACKEND (PHASE 1 FINAL)`);
    console.log(` Server đang chạy tại cổng: ${PORT}`);
    console.log(` Synchronising state via Socket.io`);
    console.log(`======================================================`);
});