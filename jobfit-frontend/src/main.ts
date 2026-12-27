import { createApp } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import Explore from './views/Explore.vue'
import { canUseLab } from './lab'
import './styles/base.css'
import './styles/workspace.css'
import './styles/editors.css'

const router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'explore', component: Explore, meta: { title: '岗位发现' } },
    {
      path: '/review',
      name: 'review',
      component: () => import('./views/ReviewDesk.vue'),
      meta: { title: 'AI 简历对照' },
    },
    { path: '/saved', name: 'saved', component: Explore, meta: { title: '我的收藏' } },
    {
      path: '/applications',
      name: 'applications',
      component: () => import('./views/ApplicationDesk.vue'),
      meta: { title: '投递记录' },
    },
    {
      path: '/lab',
      name: 'lab',
      beforeEnter: () => (canUseLab() ? true : '/'),
      component: () => import('./views/SearchLab.vue'),
      meta: { title: '本机检索' },
    },
    {
      path: '/resumes',
      name: 'resumes',
      component: () => import('./views/ResumeDesk.vue'),
      meta: { title: '我的简历' },
    },
    {
      path: '/admin',
      name: 'admin',
      component: () => import('./views/AdminDesk.vue'),
      meta: { title: '岗位管理' },
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: () => ({ top: 0 }),
})
router.afterEach((to) => {
  document.title = 'JobFit · ' + to.meta.title
})
createApp(App).use(router).mount('#app')
