parent=[0]
def root(i):
 while parent[i]!=i:
  parent[i]=parent[parent[i]]
  i=parent[i]
 return i
faces=0
for line in open('Head.obj'):
 if line.startswith('v '):parent.append(len(parent))
 if line.startswith('f '):
  a,b,c=map(int,line.split()[1:])
  parent[root(b)]=root(a)
  parent[root(c)]=root(a)
  faces+=1
print(len(parent)-1,faces,len({root(i) for i in range(1,len(parent))}))
