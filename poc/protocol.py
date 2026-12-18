"""Incremental JPEG boundary scanner; marker bytes inside APP segments are data."""
class JpegScanner:
    def __init__(self): self.reset()
    def reset(self): self.cursor=2; self.entropy=False
    def end(self,b):
        p=self.cursor; n=len(b)
        while p<n:
            if self.entropy:
                while p<n and b[p]!=255: p+=1
                if p+1>=n: self.cursor=p; return -1
                m=b[p+1]
                if m==0 or 208<=m<=215: p+=2; continue
                if m==255: p+=1; continue
                self.entropy=False
            if p+1>=n: self.cursor=p; return -1
            if b[p]!=255: return -2
            marker=b[p+1]
            if marker==255: p+=1; continue
            if marker==217: return p+2
            if marker in (0,216): return -2
            if marker==1 or 208<=marker<=215: p+=2; continue
            if p+3>=n: self.cursor=p; return -1
            length=int.from_bytes(b[p+2:p+4],'big')
            if length<2: return -2
            if p+2+length>n: self.cursor=p; return -1
            p+=2+length
            if marker==218: self.entropy=True
        self.cursor=p
        return -1
