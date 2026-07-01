const { io } = require('socket.io-client');

const socket = io('http://localhost:3000');

socket.on('connect', () => {
    console.log('Connected to backend:', socket.id);

    socket.emit('translate_message', {
        message: 'Hola, estoy probando mi traductor en tiempo real.',
        targetLanguage: 'English',
    });
});

socket.on('translated_message', (data) => {
    console.log('Translation received:');
    console.log(data);
    socket.disconnect();
});

socket.on('connect_error', (error) => {
    console.error('Connection error:', error.message);
});