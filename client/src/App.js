import React, { useRef, useState, useEffect, useCallback } from 'react';
import { Calendar, User, Settings, Camera, LogOut, CheckCircle, XCircle, Users, UserPlus } from 'lucide-react';

const dataURItoBlob = (dataURI) => {
  const byteString = atob(dataURI.split(',')[1]);
  const mimeString = dataURI.split(',')[0].split(':')[1].split(';')[0];
  const ab = new ArrayBuffer(byteString.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < byteString.length; i++) {
    ia[i] = byteString.charCodeAt(i);
  }
  return new Blob([ab], { type: mimeString });
};

const Webcam = React.forwardRef(({ audio, screenshotFormat, videoConstraints, className, ...props }, ref) => {
  const videoRef = useRef(null);
  const [stream, setStream] = useState(null);

  useEffect(() => {
    const startCamera = async () => {
      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({ 
          video: videoConstraints || true, 
          audio: audio || false 
        });
        setStream(mediaStream);
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
        }
      } catch (error) {
        console.error('Error accessing camera:', error);
      }
    };
    startCamera();
    return () => {
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
      }
    };
  }, [audio, videoConstraints]);

  React.useImperativeHandle(ref, () => ({
    getScreenshot: () => {
      if (!videoRef.current || !stream) return null;
      const canvas = document.createElement('canvas');
      const video = videoRef.current;
      
      const videoWidth = video.videoWidth;
      const videoHeight = video.videoHeight;
      const aspectRatio = videoWidth / videoHeight;
      
      const targetWidth = 400;
      const targetHeight = targetWidth / aspectRatio;
      
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      return canvas.toDataURL('image/jpeg', 0.9);
    }
  }));

  return <video ref={videoRef} autoPlay playsInline className={className} {...props} />;
});

const mockAdmin = { username: 'admin', password: 'admin123' };

const AttendanceDashboard = () => {
  const webcamRef = useRef(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [loginMode, setLoginMode] = useState('student');
  const [showLogin, setShowLogin] = useState(true);
  const [showCamera, setShowCamera] = useState(false);
  const [status, setStatus] = useState('Ready');
  const [blinkInProgress, setBlinkInProgress] = useState(false);
  const [students, setStudents] = useState([]);

  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [showRegistration, setShowRegistration] = useState(false);
  const [registerForm, setRegisterForm] = useState({ name: '', roll: '', dept: 'CSE', username: '', password: '' });

  const [showRegistrationOauth, setShowRegistrationOauth] = useState(false);
  const [oauthData, setOauthData] = useState(null);
  const [oauthRegisterForm, setOauthRegisterForm] = useState({ roll: '', dept: 'CSE' });

  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [attendanceData, setAttendanceData] = useState([]);
  const [semester, setSemester] = useState(1);
  const [subject, setSubject] = useState('maths');

  const mockAttendance = [
    { date: '2025-01-15', present: true, subject: 'maths' },
    { date: '2025-01-17', present: true, subject: 'maths' },
    { date: '2025-01-20', present: true, subject: 'chemistry' },
  ];

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const googleLogin = params.get('google_login');
    const googleId = params.get('id');
    const name = params.get('name');
    const email = params.get('email');
    const roll = params.get('roll');
    const dept = params.get('dept');
    const criticalError = params.get('login_error');

    if (criticalError) {
      setStatus(`Login Error: Authentication failed. Please try again or check your credentials.`);
      window.history.replaceState({}, document.title, window.location.pathname);
      setShowLogin(true);
    } else if (googleLogin === 'success' && googleId && name && roll && dept) {
      // Existing Google user - log them in directly
      setCurrentUser({
        id: parseInt(googleId),
        name: name,
        roll: roll,
        dept: dept,
        role: 'student',
        username: null // OAuth users don't have username/password
      });
      setShowLogin(false);
      setStatus('Welcome back!');
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (googleId && name && email && !roll) {
      // New Google user - redirect to registration
      setOauthData({ googleId, name, email });
      setOauthRegisterForm(prev => ({ ...prev, name, email }));
      setShowRegistrationOauth(true);
      setShowLogin(false);
      setStatus(`Welcome, ${name}! Please complete your student profile and capture your face.`);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  useEffect(() => {
    if (currentUser && currentUser.role === 'student') {
      fetch(`http://localhost:8000/attendance/${currentUser.id}`)
        .then(res => res.json())
        .then(data => setAttendanceData(data.map(d => ({...d, present: true}))))
        .catch(() => setAttendanceData(mockAttendance));
    }

    if (currentUser?.role === 'admin') {
      fetch('http://localhost:8000/students')
        .then(res => res.json())
        .then(data => setStudents(data))
        .catch(err => console.error('Failed to fetch students:', err));
    }
  }, [currentUser]);

  const handleLogin = async () => {
    setStatus('Logging in...');
    if (loginMode === 'admin') {
      if (loginForm.username === mockAdmin.username && loginForm.password === mockAdmin.password) {
        setCurrentUser({ id: 999, ...mockAdmin, role: 'admin', name: 'Administrator' });
        setShowLogin(false);
        setStatus('Login successful!');
      } else {
        setStatus('Invalid admin credentials');
      }
    } else {
      try {
        const response = await fetch('http://localhost:8000/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: loginForm.username, password: loginForm.password })
        });
        const data = await response.json();
        if (response.ok && data.authenticated) {
          setCurrentUser({
            ...data.user,
            role: 'student',
            roll: data.user.roll_number,
            dept: data.user.department,
          });
          setShowLogin(false);
          setStatus('Welcome back!');
        } else {
          setStatus(data.detail || 'Invalid student credentials');
        }
      } catch (error) {
        console.error('Login error:', error);
        setStatus('Login failed. Please try again.');
      }
    }
  };

  const handleGoogleLogin = () => {
    setStatus('Redirecting to Google...');
    window.location.href = 'http://localhost:8000/login/google';
  };

  const handleLogout = () => {
    fetch('http://localhost:8000/logout').catch(err => console.error("Logout API failed:", err)); 
    
    setCurrentUser(null);
    setShowLogin(true);
    setShowCamera(false);
    setShowRegistration(false);
    setShowRegistrationOauth(false);
    setOauthData(null);
    setOauthRegisterForm({ roll: '', dept: 'CSE' });
    setLoginForm({ username: '', password: '' });
    setStatus('Logged out successfully.');
  };

  const handleRegistration = async (isOAuth = false) => {
    const form = isOAuth ? oauthRegisterForm : registerForm;

    if (!form.roll.trim() || !form.dept.trim()) {
      setStatus('Roll Number and Department are required.');
      return;
    }
    if (!isOAuth && (!form.name.trim() || !form.username.trim() || !form.password.trim())) {
      setStatus('All standard registration fields are required.');
      return;
    }

    if (!showCamera) {
      setShowCamera(true);
      setStatus('Position your face in the camera and click "Capture Face"');
      return;
    }

    setStatus('Processing registration...');
    const imageSrc = webcamRef.current?.getScreenshot();
    if (!imageSrc) {
      setStatus('Failed to capture image. Please ensure camera access is allowed.');
      return;
    }

    const imageBlob = dataURItoBlob(imageSrc);
    const formData = new FormData();
    formData.append('file', imageBlob, 'registration.jpg');

    const headers = {
      'x-user-name': isOAuth ? oauthData.name : form.name, 
      'x-user-roll': form.roll,
      'x-user-dept': form.dept,
    };

    if (isOAuth) {
      headers['x-google-id'] = oauthData.googleId;
      headers['x-user-username'] = oauthData.email;
    } else {
      headers['x-user-username'] = form.username;
      headers['x-user-password'] = form.password;
    }

    try {
      const response = await fetch('http://localhost:8000/register', {
        method: 'POST',
        headers: headers,
        body: formData,
      });

      const data = await response.json();

      if (response.ok && data.registered) {
        setStatus(`Successfully registered: ${data.user.name}. Please log in.`);
        
        setShowRegistration(false);
        setShowRegistrationOauth(false);
        setShowCamera(false);
        setRegisterForm({ name: '', roll: '', dept: 'CSE', username: '', password: '' });
        setOauthRegisterForm({ roll: '', dept: 'CSE' });
        setShowLogin(true); 

        fetch('http://localhost:8000/students')
          .then(res => res.json())
          .then(data => setStudents(data))
          .catch(err => console.error('Failed to fetch students after reg:', err));
          
      } else {
        setStatus(data.detail || 'Registration failed. Check roll number or try again.');
      }
    } catch (error) {
      console.error('Registration error:', error);
      setStatus('Registration failed due to a network error.');
    }
  };

  const handleAttendanceCapture = async () => {
    if (currentUser === null) {
        setStatus("Error: Must be logged in to mark attendance.");
        setShowCamera(false);
        return;
    }
    
    if (!showCamera) {
      setStatus('Please wait for camera to start...');
      setShowCamera(true);
      return;
    }

    setBlinkInProgress(true);
    setStatus('Capturing blink sequence (5 frames). Please blink clearly now...');

    const frames = [];
    for (let i = 0; i < 5; i++) {
      const screenshot = webcamRef.current?.getScreenshot();
      if (screenshot) {
        frames.push(dataURItoBlob(screenshot));
      } else {
        setStatus('Failed to capture frames. Restarting camera.');
        setBlinkInProgress(false);
        setShowCamera(false);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    
    setStatus('Sending frames for Liveness Check...');

    const formData = new FormData();
    frames.forEach((blob, i) => {
      formData.append('files', blob, `frame_${i}.jpg`);
    });

    formData.append('user_id', currentUser.id.toString());

    try {
      const response = await fetch('http://localhost:8000/blink_sequence', {
        method: 'POST',
        headers: {
          'x-branch': currentUser.dept,
          'x-semester': semester.toString(),
          'x-subject': subject,
        },
        body: formData,
      });
      const data = await response.json();

      if (response.ok && data.blinked) {
        const today = new Date().toISOString().split('T')[0];
        setAttendanceData(prev => [...prev, { date: today, present: true, subject, branch: currentUser.dept, semester }]);
        setStatus('Attendance recorded successfully!');
        setShowCamera(false);
      } else {
        setStatus(data.message || 'Blink not detected. Try again.');
      }
    } catch (err) {
      console.error(err);
      setStatus('Failed to contact server for attendance check.');
    } finally {
      setBlinkInProgress(false);
    }
  };

  const generateCalendar = useCallback(() => {
    const firstDay = new Date(selectedYear, selectedMonth, 1);
    const lastDay = new Date(selectedYear, selectedMonth + 1, 0);
    const daysInMonth = lastDay.getDate();
    const startingDayOfWeek = firstDay.getDay();

    const calendar = [];

    for (let i = 0; i < startingDayOfWeek; i++) {
      calendar.push(null);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${selectedYear}-${(selectedMonth + 1).toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
      const attendance = attendanceData.find(a => a.date.startsWith(dateStr));
      calendar.push({ day, attendance });
    }

    return calendar;
  }, [selectedYear, selectedMonth, attendanceData]);

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  if (showRegistrationOauth) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-xl p-8 w-full max-w-lg">
          <div className="text-center mb-8">
            <h1 className="text-3xl font-bold text-gray-800 mb-2">Complete Registration</h1>
            <p className="text-gray-600">You are logged in with Google. Just a few more steps!</p>
            {oauthData?.email && <p className="text-sm text-gray-500 mt-1">Email: {oauthData.email}</p>}
          </div>

          <div className="space-y-4">
            <input
              type="text"
              placeholder="Full Name (from Google)"
              value={oauthData?.name || ''}
              disabled
              className="w-full px-4 py-3 border border-gray-300 rounded-lg bg-gray-100 text-gray-700"
            />
            <div className="grid grid-cols-2 gap-4">
              <input
                type="text"
                placeholder="Roll Number"
                value={oauthRegisterForm.roll}
                onChange={(e) => setOauthRegisterForm({ ...oauthRegisterForm, roll: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
              <select
                value={oauthRegisterForm.dept}
                onChange={(e) => setOauthRegisterForm({ ...oauthRegisterForm, dept: e.target.value })}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
              >
                <option value="CSE">CSE</option>
                <option value="IT">IT</option>
                <option value="EEE">EEE</option>
                <option value="ECE">ECE</option>
                <option value="MECH">MECH</option>
              </select>
            </div>
            
            {showCamera && (
              <div className="mt-4 flex flex-col items-center space-y-3">
                <p className="text-sm text-gray-600 font-semibold">Step 2: Capture Your Face</p>
                <Webcam
                  audio={false}
                  ref={webcamRef}
                  screenshotFormat="image/jpeg"
                  videoConstraints={{ facingMode: 'user' }}
                  className="w-full max-w-xs mx-auto rounded-lg shadow-md border border-blue-200"
                />
              </div>
            )}

            <button
              onClick={() => handleRegistration(true)}
              className="w-full bg-blue-600 text-white py-3 rounded-lg font-medium hover:bg-blue-700 transition-colors"
            >
              {showCamera ? 'Finish Registration & Save Face' : 'Start Camera to Capture Face'}
            </button>
          </div>
          
          {status !== 'Ready' && (
            <div className={`mt-4 p-3 rounded-lg ${
              status.includes('Invalid') || status.includes('error') || status.includes('exists') || status.includes('failed')
                ? 'bg-red-50 border border-red-200'
                : 'bg-blue-50 border border-blue-200'
            }`}>
              <p className={
                status.includes('Invalid') || status.includes('error') || status.includes('exists') || status.includes('failed')
                  ? 'text-red-700 text-sm'
                  : 'text-blue-700 text-sm'
              }>{status}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (showLogin) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-xl p-8 w-full max-w-md">
          <div className="text-center mb-8">
            <h1 className="text-3xl font-bold text-gray-800 mb-2">Attendance System</h1>
            <p className="text-gray-600">Face Recognition Based</p>
          </div>

          <div className="flex mb-6 bg-gray-100 rounded-lg p-1">
            <button
              onClick={() => {
                setLoginMode('student');
                setStatus('Ready');
              }}
              className={`flex-1 py-2 px-4 rounded-md text-sm font-medium transition-colors ${
                loginMode === 'student' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600 hover:text-gray-800'
              }`}
            >
              <User className="w-4 h-4 inline mr-2" />
              Student
            </button>
            <button
              onClick={() => {
                setLoginMode('admin');
                setStatus('Ready');
              }}
              className={`flex-1 py-2 px-4 rounded-md text-sm font-medium transition-colors ${
                loginMode === 'admin' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600 hover:text-gray-800'
              }`}
            >
              <Settings className="w-4 h-4 inline mr-2" />
              Admin
            </button>
          </div>

          <div className="space-y-4">
            <input
              type="text"
              placeholder="Username"
              value={loginForm.username}
              onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })}
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
            <input
              type="password"
              placeholder="Password"
              value={loginForm.password}
              onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
              onKeyPress={(e) => e.key === 'Enter' && handleLogin()}
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
            <button
              onClick={handleLogin}
              className="w-full bg-blue-600 text-white py-3 rounded-lg font-medium hover:bg-blue-700 transition-colors"
            >
              Login as {loginMode === 'admin' ? 'Admin' : 'Student'}
            </button>

            {loginMode === 'student' && (
              <>
                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-gray-300"></div>
                  <span className="flex-shrink mx-4 text-gray-500 text-sm">OR</span>
                  <div className="flex-grow border-t border-gray-300"></div>
                </div>
                <button
                  onClick={handleGoogleLogin}
                  className="w-full bg-white border-2 border-gray-300 text-gray-700 py-3 rounded-lg font-medium hover:bg-gray-50 transition-colors flex items-center justify-center space-x-2"
                >
                  <svg className="w-5 h-5" viewBox="0 0 48 48">
                    <path fill="#FFC107" d="M43.611,20.083H42V20H24v8h11.303c-1.649,4.657-6.08,8-11.303,8c-6.627,0-12-5.373-12-12s5.373-12,12-12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C12.955,4,4,12.955,4,24s8.955,20,20,20s20-8.955,20-20C44,22.659,43.862,21.35,43.611,20.083z" />
                    <path fill="#FF3D00" d="M6.306,14.691l6.571,4.819C14.655,15.108,18.961,12,24,12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C16.318,4,9.665,8.39,6.306,14.691z" />
                    <path fill="#4CAF50" d="M24,44c5.166,0,9.86-1.977,13.409-5.192l-6.19-5.238C29.211,35.091,26.715,36,24,36c-5.202,0-9.619-3.317-11.283-7.946l-6.522,5.025C9.505,39.556,16.227,44,24,44z" />
                    <path fill="#1976D2" d="M43.611,20.083H42V20H24v8h11.303c-0.792,2.237-2.231,4.166-4.087,5.571c0.001-0.001,0.002-0.001,0.003-0.002l6.19,5.238C36.971,39.205,44,34,44,24C44,22.659,43.862,21.35,43.611,20.083z" />
                  </svg>
                  <span>Login with Google</span>
                </button>
              </>
            )}
            
            <button
              onClick={() => {
                setShowRegistration(true); 
                setShowLogin(false);
              }}
              className="w-full bg-gray-200 text-gray-700 py-3 rounded-lg font-medium hover:bg-gray-300 transition-colors flex items-center justify-center space-x-2"
            >
              <UserPlus className="w-4 h-4" />
              <span>New Standard Registration</span>
            </button>
          </div>

          {status !== 'Ready' && (
            <div className={`mt-4 p-3 rounded-lg ${
              status.includes('Invalid') || status.includes('error') || status.includes('failed') || status.includes('Error')
                ? 'bg-red-50 border border-red-200'
                : 'bg-green-50 border border-green-200'
            }`}>
              <p className={
                status.includes('Invalid') || status.includes('error') || status.includes('failed') || status.includes('Error')
                  ? 'text-red-700 text-sm'
                  : 'text-green-700 text-sm'
              }>{status}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (showRegistration) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-xl p-8 w-full max-w-lg">
          <div className="text-center mb-8">
            <h1 className="text-3xl font-bold text-gray-800 mb-2">New Student Registration</h1>
            <p className="text-gray-600">Register with a custom username and password</p>
          </div>

          <div className="space-y-4">
            <input
              type="text"
              placeholder="Student Name"
              value={registerForm.name}
              onChange={(e) => setRegisterForm({ ...registerForm, name: e.target.value })}
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-4">
              <input
                type="text"
                placeholder="Roll Number"
                value={registerForm.roll}
                onChange={(e) => setRegisterForm({ ...registerForm, roll: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
              <select
                value={registerForm.dept}
                onChange={(e) => setRegisterForm({ ...registerForm, dept: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
              >
                <option value="CSE">CSE</option>
                <option value="IT">IT</option>
                <option value="EEE">EEE</option>
                <option value="ECE">ECE</option>
                <option value="MECH">MECH</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <input
                type="text"
                placeholder="Username"
                value={registerForm.username}
                onChange={(e) => setRegisterForm({ ...registerForm, username: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
              <input
                type="password"
                placeholder="Password"
                value={registerForm.password}
                onChange={(e) => setRegisterForm({ ...registerForm, password: e.target.value })}
                className="px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>

            {showCamera && (
              <div className="mt-4 flex flex-col items-center space-y-3">
                <p className="text-sm text-gray-600 font-semibold">Step 2: Capture Your Face</p>
                <Webcam
                  audio={false}
                  ref={webcamRef}
                  screenshotFormat="image/jpeg"
                  videoConstraints={{ facingMode: 'user' }}
                  className="w-full max-w-xs mx-auto rounded-lg shadow-md border border-blue-200"
                />
              </div>
            )}

            <div className="flex space-x-4">
              <button
                onClick={() => handleRegistration(false)}
                className="flex-1 bg-blue-600 text-white px-6 py-3 rounded-lg font-medium hover:bg-blue-700 transition-colors"
              >
                {showCamera ? 'Capture Face & Register' : 'Start Camera'}
              </button>
              <button
                onClick={() => {
                  setShowRegistration(false);
                  setShowLogin(true);
                  setShowCamera(false);
                  setRegisterForm({ name: '', roll: '', dept: 'CSE', username: '', password: '' });
                  setStatus('Ready');
                }}
                className="bg-gray-600 text-white px-6 py-3 rounded-lg font-medium hover:bg-gray-700 transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
          
          {status !== 'Ready' && (
            <div className={`mt-4 p-3 rounded-lg ${
              status.includes('error') || status.includes('Invalid') || status.includes('exists') || status.includes('failed')
                ? 'bg-red-50 border border-red-200'
                : 'bg-blue-50 border border-blue-200'
            }`}>
              <p className={
                status.includes('error') || status.includes('Invalid') || status.includes('exists') || status.includes('failed')
                  ? 'text-red-700 text-sm'
                  : 'text-blue-700 text-sm'
              }>{status}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-lg text-gray-600">Loading...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow-sm border-b sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <div className="flex items-center">
              <h1 className="text-xl font-semibold text-gray-800">
                {currentUser.role === 'admin' ? 'Admin Dashboard' : 'Student Dashboard'}
              </h1>
            </div>
            <div className="flex items-center space-x-4">
              <span className="text-gray-600 text-sm md:text-base">
                Welcome, <span className="font-semibold text-blue-600">{currentUser.name}</span>
              </span>
              {currentUser.role === 'student' && (
                <button
                  onClick={() => setShowCamera(!showCamera)}
                  className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors flex items-center text-sm md:text-base"
                >
                  <Camera className="w-4 h-4 mr-2" />
                  Mark Attendance
                </button>
              )}
              <button
                onClick={handleLogout}
                className="text-gray-600 hover:text-red-600 transition-colors flex items-center text-sm md:text-base"
              >
                <LogOut className="w-4 h-4 mr-1" />
                Logout
              </button>
            </div>
          </div>
        </div>
      </nav>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {currentUser.role === 'admin' ? (
          <div className="space-y-8">
            <div className="bg-white rounded-lg shadow p-6">
              <h2 className="text-2xl font-bold text-gray-800 mb-6 flex items-center">
                <Users className="w-6 h-6 mr-2" />
                Student Management ({students.length} Total)
              </h2>
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-gray-100 border-b">
                      <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Name</th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Roll Number</th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Department</th>
                      <th className="px-6 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Username</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {students.map(student => (
                      <tr key={student.id} className="hover:bg-gray-50">
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">{student.name}</td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{student.roll_number}</td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{student.department}</td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{student.username || 'OAuth'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              <div className="lg:col-span-2 space-y-8">
                {showCamera && (
                  <div className="bg-white rounded-lg shadow-xl p-6 border-t-4 border-blue-500">
                    <h2 className="text-2xl font-bold text-gray-800 mb-6">Mark Your Attendance</h2>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                      <div className="text-gray-700 font-semibold">Branch: {currentUser.dept}</div>
                      <select
                        value={semester}
                        onChange={(e) => setSemester(parseInt(e.target.value))}
                        className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      >
                        <option value={1}>Semester 1</option>
                        <option value={2}>Semester 2</option>
                      </select>
                      {semester === 1 ? (
                        <select
                          value={subject}
                          onChange={(e) => setSubject(e.target.value)}
                          className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
                        >
                          <option value="maths">Maths</option>
                          <option value="physics">Physics</option>
                          <option value="chemistry">Chemistry</option>
                          <option value="c programming">C Programming</option>
                          <option value="os">OS</option>
                        </select>
                      ) : (
                        <select
                          value={subject}
                          onChange={(e) => setSubject(e.target.value)}
                          className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
                        >
                          <option value="dbms">DBMS</option>
                          <option value="web">Web</option>
                          <option value="oops">OOPs</option>
                          <option value="python">Python</option>
                          <option value="java">Java</option>
                        </select>
                      )}
                      <button
                        onClick={() => setShowCamera(false)}
                        className="bg-gray-600 text-white px-4 py-2 rounded-lg hover:bg-gray-700 transition-colors"
                      >
                        Close Camera
                      </button>
                    </div>
                    <div className="flex flex-col items-center space-y-4">
                      <Webcam
                        audio={false}
                        ref={webcamRef}
                        screenshotFormat="image/jpeg"
                        videoConstraints={{ facingMode: 'user' }}
                        className="w-full max-w-sm rounded-lg shadow-md"
                      />
                      <p className="text-sm text-gray-500 font-medium">Ensure your face is visible and blink clearly when you click the button</p>
                      <button
                        onClick={handleAttendanceCapture}
                        disabled={blinkInProgress}
                        className="bg-green-600 text-white px-6 py-3 rounded-xl font-bold text-lg hover:bg-green-700 transition-all disabled:opacity-50 shadow-lg"
                      >
                        {blinkInProgress ? 'Detecting Blink...' : 'Confirm Presence & Mark Attendance'}
                      </button>
                      {status && status !== 'Ready' && (
                        <div className={`p-3 rounded-lg w-full max-w-sm text-center ${
                          status.includes('error') || status.includes('failed') || status.includes('Blink not detected')
                            ? 'bg-red-50 border border-red-200 text-red-700'
                            : 'bg-blue-50 border border-blue-200 text-blue-700'
                        }`}>
                          <p>{status}</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <div className="lg:col-span-1">
                <div className="bg-white rounded-lg shadow p-6 border-t-4 border-blue-500">
                  <h2 className="text-2xl font-bold text-gray-800 mb-6 flex items-center">
                    <User className="w-6 h-6 mr-2 text-blue-500" />
                    Profile
                  </h2>
                  <div className="space-y-4">
                    <div className="bg-gray-50 p-4 rounded-lg">
                      <label className="block text-xs font-medium text-gray-500 uppercase mb-1">Name</label>
                      <p className="text-gray-900 font-semibold">{currentUser.name}</p>
                    </div>
                    <div className="bg-gray-50 p-4 rounded-lg">
                      <label className="block text-xs font-medium text-gray-500 uppercase mb-1">Roll Number</label>
                      <p className="text-gray-900 font-semibold">{currentUser.roll}</p>
                    </div>
                    <div className="bg-gray-50 p-4 rounded-lg">
                      <label className="block text-xs font-medium text-gray-500 uppercase mb-1">Department</label>
                      <p className="text-gray-900 font-semibold">{currentUser.dept}</p>
                    </div>
                    <div className="bg-gray-50 p-4 rounded-lg">
                      <label className="block text-xs font-medium text-gray-500 uppercase mb-1">Auth Method</label>
                      <p className="text-gray-900 font-semibold">{currentUser.username ? 'Standard' : 'Google OAuth'}</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-lg shadow p-6 border-t-4 border-indigo-500">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6">
                <h2 className="text-2xl font-bold text-gray-800 flex items-center mb-4 sm:mb-0">
                  <Calendar className="w-6 h-6 mr-2 text-indigo-500" />
                  Attendance Log
                </h2>
                <div className="flex items-center space-x-4">
                  <select
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(parseInt(e.target.value))}
                    className="px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none text-sm"
                  >
                    {monthNames.map((month, index) => (
                      <option key={index} value={index}>{month}</option>
                    ))}
                  </select>
                  <select
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(parseInt(e.target.value))}
                    className="px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none text-sm"
                  >
                    <option value={2024}>2024</option>
                    <option value={2025}>2025</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-7 gap-1 mb-4">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                  <div key={day} className="p-2 text-center font-medium text-gray-500 text-sm border-b-2 border-gray-200">
                    {day}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {generateCalendar().map((item, index) => (
                  <div
                    key={index}
                    className={`aspect-square flex flex-col items-center justify-center border rounded-lg transition-all ${
                      item === null
                        ? 'bg-gray-50'
                        : item.attendance
                          ? item.attendance.present
                            ? 'bg-green-100 hover:bg-green-200 border-green-300'
                            : 'bg-red-100 hover:bg-red-200 border-red-300'
                          : 'bg-white hover:bg-gray-50 border-gray-200'
                    }`}
                    title={item?.attendance ? `Subject: ${item.attendance.subject}` : ''}
                  >
                    {item && (
                      <>
                        <span className="text-sm font-medium text-gray-700">{item.day}</span>
                        {item.attendance && (
                          <div className="mt-1">
                            {item.attendance.present ? (
                              <CheckCircle className="w-4 h-4 text-green-600" />
                            ) : (
                              <XCircle className="w-4 h-4 text-red-600" />
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
              <div className="mt-6 flex flex-col sm:flex-row items-center justify-between space-y-2 sm:space-y-0 text-sm border-t pt-4">
                <div className="flex items-center space-x-4">
                  <div className="flex items-center">
                    <CheckCircle className="w-4 h-4 text-green-500 mr-2" />
                    <span>Present</span>
                  </div>
                  <div className="flex items-center">
                    <XCircle className="w-4 h-4 text-red-500 mr-2" />
                    <span>Absent</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AttendanceDashboard;