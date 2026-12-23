# Real key presses, one line of names at a time ("ctrl+alt+Right"), sent only to Firefox.
import ctypes, sys, time
from ctypes import wintypes as w
u = ctypes.WinDLL('user32', use_last_error=True)
VK = {'ctrl':0x11,'alt':0x12,'shift':0x10,'insert':0x2D,'Return':0x0D,'Tab':9,'space':0x20,'Escape':0x1B,
      'Down':0x28,'Up':0x26,'Left':0x25,'Right':0x27,'Home':0x24,'End':0x23,'F7':0x76}
EXT = {0x2D,0x28,0x26,0x25,0x27,0x24,0x23}
class KI(ctypes.Structure):
    _fields_=[('wVk',w.WORD),('wScan',w.WORD),('dwFlags',w.DWORD),('time',w.DWORD),('x',ctypes.c_size_t)]
class MI(ctypes.Structure):
    _fields_=[('dx',w.LONG),('dy',w.LONG),('d',w.DWORD),('f',w.DWORD),('t',w.DWORD),('x',ctypes.c_size_t)]
class U(ctypes.Union): _fields_=[('ki',KI),('mi',MI)]
class IN(ctypes.Structure): _fields_=[('type',w.DWORD),('u',U)]
def send(vk,up):
    f=(1 if vk in EXT else 0)|(2 if up else 0)
    i=IN(1,U(ki=KI(vk,u.MapVirtualKeyW(vk,0),f,0,0)))
    if u.SendInput(1,ctypes.byref(i),ctypes.sizeof(IN))!=1: raise ctypes.WinError(ctypes.get_last_error())
    time.sleep(.02)
def cls(h):
    b=ctypes.create_unicode_buffer(99); u.GetClassNameW(h,b,99); return b.value
def title(h):
    b=ctypes.create_unicode_buffer(300); u.GetWindowTextW(h,b,300); return b.value
def front():
    if cls(u.GetForegroundWindow())=='MozillaWindowClass': return True
    found=[]
    P=ctypes.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
    def each(h,_):
        if u.IsWindowVisible(h) and cls(h)=='MozillaWindowClass': found.append(h)
        return True
    u.EnumWindows(P(each),0)
    for h in found:
        send(0x12,False); send(0x12,True)
        u.ShowWindow(h,3); u.SetForegroundWindow(h); time.sleep(.4)
        if u.GetForegroundWindow()==h: return True
    return False
for line in sys.stdin:
    line=line.strip()
    ok=front()
    if line!='front' and ok:
        ks=[VK.get(k) or ord(k.upper()) for k in line.split('+')]
        for k in ks: send(k,False)
        for k in reversed(ks): send(k,True)
    h=u.GetForegroundWindow()
    print(('ok ' if ok else 'NOT IN FRONT ')+cls(h)+' | '+title(h).encode('ascii','replace').decode(),flush=True)
