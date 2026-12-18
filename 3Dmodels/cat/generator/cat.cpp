#include <openvdb/openvdb.h>
#include <openvdb/tools/VolumeToMesh.h>
#include <igl/writeOBJ.h>
#include <cmath>
using namespace openvdb;
double sq(double x){return x*x;}
double bell(double x){return exp(-x*x);}
double field(double x,double y,double z,bool ear){
 if(ear){
   // asymmetric taper, ear axis runs outwards towards the tip
   double t=(y-476)/281, a=(x-333)/1.10+64*t,b=z+44*t;
   return 105*(sq((a*.79-b*.613)/(179+30*t-26*t*t))+sq((a*.613+b*.79)/(139+12*t-18*t*t))+t*t-1);
 }
 double t=(y-758.5)/405.5;
 double tuft=69*bell((y-766)/43)*bell(z/165);
 double w=482+36*t+17*bell((y-851)/68)+tuft;
 double muzzle=64*bell(x/138)*(.5+.5*tanh((y-786)/23));
 double depth=z>0?395+15*t+muzzle:435;
 return 200*(sq(x/w)+sq(z/depth)+t*t-1);
}
void build(bool ear){
 auto g=FloatGrid::create(18);
 const double h=3;
 g->setTransform(math::Transform::createLinearTransform(h));
 auto acc=g->getAccessor();
 for(int i=ear?0:-190;i<191;++i)
 for(int j=55;j<(ear?265:400);++j)
 for(int k=ear?-70:-155;k<(ear?100:165);++k){
   double head=field(i*h,j*h,k*h,false);
   double pinna=field(std::abs(i)*h,j*h,k*h,true);
   // Smooth union through a narrow band at the ear roots.
   double f=std::min(head,pinna)-sq(std::max(0.,78.-std::abs(head-pinna)))/312.;
   if(f<18)acc.setValue(Coord(i,j,k),std::max(-18.,f));
 }
 std::vector<Vec3s> p;std::vector<Vec4I> q;
 tools::volumeToMesh(*g,p,q,0.);
 Eigen::MatrixXd V(p.size(),3);Eigen::MatrixXi F(q.size()*2,3);
 for(size_t i=0;i<p.size();i++)V.row(i)<<p[i][0],-p[i][2],758-p[i][1];
 for(size_t i=0;i<q.size();i++){
  auto v=q[i];F.row(i*2)<<v[0],v[2],v[1];F.row(i*2+1)<<v[0],v[3],v[2];
 }
 if(!igl::writeOBJ(ear?"Ear.obj":"Head.obj",V,F))throw std::runtime_error("OBJ");
}
int main(){initialize();build(false);}
