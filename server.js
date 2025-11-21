const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIO(server);

app.use(express.static('public'));

const rooms = new Map();

io.on('connection', (socket) => {
  console.log('User connected:', socket.id);
  
  // FIX: Track which rooms this socket has joined for efficient cleanup
  const userRooms = new Set();

  socket.on('join-room', (roomId) => {
    // Prevent duplicate joins
    if (userRooms.has(roomId)) {
      console.log(`User ${socket.id} already in room ${roomId}`);
      return;
    }
    
    socket.join(roomId);
    userRooms.add(roomId);
    
    if (!rooms.has(roomId)) {
      rooms.set(roomId, new Set());
    }
    rooms.get(roomId).add(socket.id);

    const roomSize = rooms.get(roomId).size;
    console.log(`User ${socket.id} joined room ${roomId}. Room size: ${roomSize}`);

    // Notify others in the room
    socket.to(roomId).emit('user-connected', socket.id);

    // Send list of existing users to the new user
    const otherUsers = Array.from(rooms.get(roomId)).filter(id => id !== socket.id);
    socket.emit('existing-users', otherUsers);
  });

  // WebRTC signaling
  socket.on('offer', (data) => {
    console.log(`Offer from ${socket.id} to ${data.to}`);
    io.to(data.to).emit('offer', {
      from: socket.id,
      offer: data.offer
    });
  });

  socket.on('answer', (data) => {
    console.log(`Answer from ${socket.id} to ${data.to}`);
    io.to(data.to).emit('answer', {
      from: socket.id,
      answer: data.answer
    });
  });

  socket.on('ice-candidate', (data) => {
    console.log(`ICE candidate from ${socket.id} to ${data.to}`);
    io.to(data.to).emit('ice-candidate', {
      from: socket.id,
      candidate: data.candidate
    });
  });

  socket.on('disconnect', () => {
    console.log('User disconnected:', socket.id);
    
    // FIX: Clean up more efficiently using tracked rooms
    userRooms.forEach(roomId => {
      const users = rooms.get(roomId);
      if (users) {
        users.delete(socket.id);
        socket.to(roomId).emit('user-disconnected', socket.id);
        
        // Clean up empty rooms to prevent memory leaks
        if (users.size === 0) {
          rooms.delete(roomId);
          console.log(`Room ${roomId} deleted (empty)`);
        }
      }
    });
    
    // Clear the user's room tracking
    userRooms.clear();
  });
});

const PORT = process.env.PORT || 3030;
server.listen(PORT, () => {
  console.log(`\n🎬 VibeScreen server running on port ${PORT}`);
  console.log(`\n📱 Local access: http://localhost:${PORT}`);
  console.log(`📱 Network access: http://<your-local-ip>:${PORT}`);
  console.log(`\n💡 To share with someone on the same WiFi:`);
  console.log(`   1. Find your local IP: ifconfig | grep "inet " | grep -v 127.0.0.1`);
  console.log(`   2. Share: http://<your-ip>:${PORT}?room=<room-name>\n`);
});

