// VibeScreen - WebRTC Screen Sharing App

const socket = io();
let localStream = null;
let peerConnections = new Map();
const videosContainer = document.getElementById('videos-container');
const controlsDiv = document.getElementById('controls');
const statusEl = document.getElementById('status');
const roomIdEl = document.getElementById('room-id');
const startBtn = document.getElementById('start-screen-btn');
const stopBtn = document.getElementById('stop-screen-btn');
const copyLinkBtn = document.getElementById('copy-link-btn');

// STUN servers for NAT traversal (free public servers)
const iceServers = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ]
};

// Get or create room ID from URL
let roomId = new URLSearchParams(window.location.search).get('room');
if (!roomId) {
  roomId = generateRoomId();
  window.history.replaceState({}, '', `?room=${roomId}`);
}

roomIdEl.textContent = roomId;

// Join the room
socket.emit('join-room', roomId);

// Generate a simple room ID
function generateRoomId() {
  return Math.random().toString(36).substring(2, 9);
}

// Copy link to clipboard
copyLinkBtn.addEventListener('click', () => {
  const link = window.location.href;
  navigator.clipboard.writeText(link).then(() => {
    copyLinkBtn.textContent = '✅ Copied!';
    setTimeout(() => {
      copyLinkBtn.textContent = '📋 Copy Link';
    }, 2000);
  });
});

// Toggle controls with Cmd+Shift+H
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'H' || e.key === 'h')) {
    e.preventDefault();
    controlsDiv.classList.toggle('hidden');
  }
});

// Start sharing screen
startBtn.addEventListener('click', async () => {
  try {
    localStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        cursor: 'always',
        displaySurface: 'monitor'
      },
      audio: false
    });

    // Handle screen share stop (user clicks browser's stop sharing button)
    localStream.getVideoTracks()[0].onended = () => {
      stopSharing();
    };

    // Send stream to all connected peers
    peerConnections.forEach((pc, peerId) => {
      localStream.getTracks().forEach(track => {
        pc.addTrack(track, localStream);
      });
    });

    startBtn.style.display = 'none';
    stopBtn.style.display = 'inline-block';

  } catch (err) {
    console.error('Error sharing screen:', err);
    alert('Error starting screen share. Please try again.');
  }
});

// Stop sharing screen
stopBtn.addEventListener('click', () => {
  stopSharing();
});

function stopSharing() {
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }

  startBtn.style.display = 'inline-block';
  stopBtn.style.display = 'none';
}

// Socket events
socket.on('existing-users', (users) => {
  console.log('Existing users:', users);
  users.forEach(userId => {
    createPeerConnection(userId, true);
  });
  updateStatus(users.length);
});

socket.on('user-connected', (userId) => {
  console.log('User connected:', userId);
  createPeerConnection(userId, false);
  updateStatus(peerConnections.size);
});

socket.on('user-disconnected', (userId) => {
  console.log('User disconnected:', userId);
  
  // Properly cleanup peer connection and resources
  cleanupPeerConnection(userId);

  updateStatus(peerConnections.size);
  updateVideoLayout();
});

socket.on('offer', async ({ from, offer }) => {
  console.log('Received offer from:', from);
  
  // FIX: Don't create duplicate peer connection if one already exists
  let pc = peerConnections.get(from);
  if (!pc) {
    pc = createPeerConnection(from, false);
  }
  
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  
  socket.emit('answer', {
    to: from,
    answer: pc.localDescription
  });
});

socket.on('answer', async ({ from, answer }) => {
  console.log('Received answer from:', from);
  
  const pc = peerConnections.get(from);
  if (pc) {
    await pc.setRemoteDescription(new RTCSessionDescription(answer));
  }
});

socket.on('ice-candidate', async ({ from, candidate }) => {
  console.log('Received ICE candidate from:', from);
  
  const pc = peerConnections.get(from);
  if (pc && candidate) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.error('Error adding ICE candidate:', err);
    }
  }
});

// FIX: New cleanup function to properly release all resources
function cleanupPeerConnection(userId) {
  const pc = peerConnections.get(userId);
  if (pc) {
    // Stop all transceivers to clean up media tracks
    if (pc.getTransceivers) {
      pc.getTransceivers().forEach(transceiver => {
        if (transceiver.stop) {
          transceiver.stop();
        }
      });
    }

    // Close the peer connection
    pc.close();
    
    // Remove from map
    peerConnections.delete(userId);
  }

  // Clean up video element and its stream
  const videoEl = document.getElementById(`video-${userId}`);
  if (videoEl) {
    // Stop all tracks in the stream
    if (videoEl.srcObject) {
      videoEl.srcObject.getTracks().forEach(track => {
        track.stop();
      });
      videoEl.srcObject = null;
    }
    
    // Remove from DOM
    videoEl.parentElement.remove();
  }
}

// Create peer connection
function createPeerConnection(userId, isInitiator) {
  console.log('Creating peer connection with:', userId, 'Initiator:', isInitiator);
  
  // FIX: If peer connection already exists, clean it up first
  if (peerConnections.has(userId)) {
    console.warn('Peer connection already exists for', userId, '- cleaning up old one');
    cleanupPeerConnection(userId);
  }
  
  const pc = new RTCPeerConnection(iceServers);
  peerConnections.set(userId, pc);

  // Add local stream tracks if already sharing
  if (localStream) {
    localStream.getTracks().forEach(track => {
      pc.addTrack(track, localStream);
    });
  }

  // Handle incoming tracks
  pc.ontrack = (event) => {
    console.log('Received track from:', userId);
    const remoteStream = event.streams[0];
    
    // Check if video element already exists
    let videoEl = document.getElementById(`video-${userId}`);
    if (!videoEl) {
      addVideoElement(userId, remoteStream, 'Remote Screen');
    } else {
      // FIX: Clean up old stream before assigning new one
      if (videoEl.srcObject) {
        videoEl.srcObject.getTracks().forEach(track => track.stop());
      }
      videoEl.srcObject = remoteStream;
    }
    updateVideoLayout();
  };

  // Handle ICE candidates
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit('ice-candidate', {
        to: userId,
        candidate: event.candidate
      });
    }
  };

  // Handle connection state
  pc.onconnectionstatechange = () => {
    console.log('Connection state:', pc.connectionState);
    if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
      // FIX: Use proper cleanup function
      cleanupPeerConnection(userId);
      updateVideoLayout();
    }
  };

  // FIX: Only add negotiationneeded handler for initiator and prevent multiple calls
  if (isInitiator) {
    let isNegotiating = false;
    
    pc.onnegotiationneeded = async () => {
      try {
        // Prevent multiple simultaneous negotiations
        if (isNegotiating) {
          console.log('Negotiation already in progress, skipping...');
          return;
        }
        
        isNegotiating = true;
        
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        
        socket.emit('offer', {
          to: userId,
          offer: pc.localDescription
        });
        
        // Reset flag after a short delay
        setTimeout(() => {
          isNegotiating = false;
        }, 1000);
      } catch (err) {
        console.error('Error creating offer:', err);
        isNegotiating = false;
      }
    };
  }

  return pc;
}

// Add video element to DOM
function addVideoElement(id, stream, label) {
  const wrapper = document.createElement('div');
  wrapper.className = 'video-wrapper';
  wrapper.id = `wrapper-${id}`;

  const video = document.createElement('video');
  video.id = `video-${id}`;
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;
  video.srcObject = stream;

  wrapper.appendChild(video);
  videosContainer.appendChild(wrapper);

  updateVideoLayout();
}

// Update video layout based on number of streams
function updateVideoLayout() {
  const videoCount = videosContainer.children.length;
  
  if (videoCount === 0) {
    videosContainer.className = 'videos-container';
  } else if (videoCount === 1) {
    videosContainer.className = 'videos-container single';
  } else {
    videosContainer.className = 'videos-container dual';
  }
}

// Update status message
function updateStatus(connectedUsers) {
  if (connectedUsers === 0) {
    statusEl.textContent = '⏳ Waiting for connection...';
    statusEl.className = '';
  } else {
    statusEl.textContent = `✅ Connected with ${connectedUsers} ${connectedUsers === 1 ? 'user' : 'users'}`;
    statusEl.className = 'connected';
  }
}

// FIX: Clean up everything when page is unloaded
window.addEventListener('beforeunload', () => {
  // Stop local stream
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
  }
  
  // Clean up all peer connections
  peerConnections.forEach((pc, userId) => {
    cleanupPeerConnection(userId);
  });
  
  // Disconnect socket
  socket.disconnect();
});
