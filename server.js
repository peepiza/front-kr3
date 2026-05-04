const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const webpush = require('web-push');
const bodyParser = require('body-parser');
const cors = require('cors');
const path = require('path');

const vapidKeys = {
    publicKey: 'BHR97sEUtXOrh8NiiURjtblACAQCGM1FVKlCunU7niBYA0PhR9YTrwUVeDHr5XAbdXaK9UegBcAoMdp1ZgSnWW4',
    privateKey: '9v7EA1bkjoEGjZBo2gTPO6aiKlnBgS9mCOJf_k5Jaxk'
};

webpush.setVapidDetails(
    'mailto:your-email@example.com',
    vapidKeys.publicKey,
    vapidKeys.privateKey
);

const app = express();
app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, './')));

let subscriptions = [];


const reminders = new Map();

const server = http.createServer(app);
const io = socketIo(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

io.on('connection', (socket) => {
    console.log('Клиент подключён:', socket.id);

    // Обычная задача
    socket.on('newTask', (task) => {
        console.log(' Новая задача от клиента:', task);
        io.emit('taskAdded', task);
        
        const payload = JSON.stringify({
            title: 'Новая задача',
            body: task.text,
            timestamp: new Date().toLocaleTimeString()
        });
        
        subscriptions.forEach((subscription, index) => {
            webpush.sendNotification(subscription, payload)
                .catch(err => {
                    console.error('Ошибка отправки push:', err);
                    if (err.statusCode === 410) {
                        subscriptions = subscriptions.filter(sub => sub.endpoint !== subscription.endpoint);
                    }
                });
        });
    });
    
    socket.on('newReminder', (reminder) => {
        const { id, text, reminderTime } = reminder;
        const delay = reminderTime - Date.now();
        
        console.log(`Новое напоминание: ID=${id}, текст="${text}", задержка=${Math.round(delay/1000)}с`);
        
        if (delay <= 0) {
            console.log('Время напоминания уже прошло');
            return;
        }
        
        // Сохраняем таймер
        const timeoutId = setTimeout(() => {
            console.log(`Сработало напоминание! ID=${id}, текст="${text}"`);
            
            const payload = JSON.stringify({
                title: 'Напоминание',
                body: text,
                reminderId: id
            });
            
            subscriptions.forEach(sub => {
                webpush.sendNotification(sub, payload)
                    .then(() => console.log(` Push отправлен для напоминания ${id}`))
                    .catch(err => console.error(` Push error для ${id}:`, err));
            });
            
            // Удаляем напоминание из хранилища после отправки
            reminders.delete(id);
            console.log(` Напоминание ${id} удалено из хранилища`);
        }, delay);
        
        reminders.set(id, { 
            timeoutId, 
            text, 
            reminderTime,
            socketId: socket.id
        });
        
        console.log(`Напоминание ${id} запланировано на ${new Date(reminderTime).toLocaleString()}`);
        console.log(` Всего активных напоминаний: ${reminders.size}`);
    });
    
    socket.on('deleteReminder', ({ id }) => {
        if (reminders.has(id)) {
            const reminder = reminders.get(id);
            clearTimeout(reminder.timeoutId);
            reminders.delete(id);
            console.log(` Напоминание ${id} удалено по запросу клиента`);
        }
    });
    
    socket.on('disconnect', () => {
        console.log(' Клиент отключён:', socket.id);
    });
});

app.post('/snooze', (req, res) => {
    const reminderId = parseInt(req.query.reminderId, 10);
    
    console.log(` Запрос на откладывание напоминания ${reminderId}`);
    
    if (!reminderId || !reminders.has(reminderId)) {
        console.log(`Напоминание ${reminderId} не найдено`);
        return res.status(400).json({ error: 'Reminder not found' });
    }
    
    const reminder = reminders.get(reminderId);
    
    // Отменяем предыдущий таймер
    clearTimeout(reminder.timeoutId);
    console.log(` Отменён старый таймер для ${reminderId}`);
    
    // Устанавливаем новый через 5 минут (300 000 мс)
    const snoozeDelay = 5 * 60 * 1000;
    const newReminderTime = Date.now() + snoozeDelay;
    
    const newTimeoutId = setTimeout(() => {
        console.log(` Сработало ОТЛОЖЕННОЕ напоминание! ID=${reminderId}, текст="${reminder.text}"`);
        
        const payload = JSON.stringify({
            title: 'Напоминание (отложено)',
            body: reminder.text,
            reminderId: reminderId
        });
        
        subscriptions.forEach(sub => {
            webpush.sendNotification(sub, payload)
                .catch(err => console.error('Push error:', err));
        });
        
        reminders.delete(reminderId);
        console.log(`Отложенное напоминание ${reminderId} удалено из хранилища`);
    }, snoozeDelay);
    
    // Обновляем хранилище
    reminders.set(reminderId, {
        timeoutId: newTimeoutId,
        text: reminder.text,
        reminderTime: newReminderTime,
        socketId: reminder.socketId
    });
    
    console.log(`Напоминание ${reminderId} отложено на 5 минут. Новое время: ${new Date(newReminderTime).toLocaleString()}`);
    console.log(` Всего активных напоминаний: ${reminders.size}`);
    
    res.status(200).json({ 
        message: 'Reminder snoozed for 5 minutes',
        newTime: newReminderTime
    });
});

app.post('/subscribe', (req, res) => {
    const subscription = req.body;
    const exists = subscriptions.some(sub => sub.endpoint === subscription.endpoint);
    
    if (!exists) {
        subscriptions.push(subscription);
        console.log(' Подписка сохранена. Всего подписок:', subscriptions.length);
    }
    
    res.status(201).json({ message: 'Подписка сохранена' });
});

app.post('/unsubscribe', (req, res) => {
    const { endpoint } = req.body;
    subscriptions = subscriptions.filter(sub => sub.endpoint !== endpoint);
    console.log('Подписка удалена. Всего подписок:', subscriptions.length);
    res.status(200).json({ message: 'Подписка удалена' });
});

// Получение статистики (для отладки)
app.get('/stats', (req, res) => {
    res.json({
        totalSubscriptions: subscriptions.length,
        activeReminders: reminders.size,
        remindersList: Array.from(reminders.entries()).map(([id, data]) => ({
            id,
            text: data.text,
            reminderTime: new Date(data.reminderTime).toLocaleString()
        }))
    });
});


const PORT = 3001;
server.listen(PORT, () => {
    console.log(`
    ╔═══════════════════════════════════════════════════════════════════╗
    ║              PWA Сервер с поддержкой НАПОМИНАНИЙ                  ║
    ╠═══════════════════════════════════════════════════════════════════╣
    ║  Адрес:              http://localhost:${PORT}                        ║
    ║  WebSocket:          ws://localhost:${PORT}                          ║
    ║  Напоминания:         Активны                                     ║
    ║  Откладывание:        Доступно (кнопка в уведомлении)             ║
    ╚═══════════════════════════════════════════════════════════════════╝
    `);
});